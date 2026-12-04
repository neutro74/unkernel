// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 neutro74
//! kwemu-a64-aotscan: what an ahead-of-time translator would see in an A64
//! ELF. Functions come from .eh_frame (every FDE's range); each instruction
//! is decoded as the tier decodes it (ops.decode) and sorted by how the JIT
//! emits it: inline, as a call of the reference interpreter (`generic`), or
//! not at all (handed back). Blocks are the static split at the ops that end
//! one (branches, and every target of a direct branch inside the function).
//!
//! usage: kwemu-a64-aotscan file.elf [more.elf ...]

const std = @import("std");
const ops = @import("ops.zig");
const decode = @import("decode.zig");
const emit = @import("jit/emit.zig");

const Fn = struct { lo: u64, hi: u64 };

const Elf = struct {
    bytes: []const u8,
    phoff: u64,
    phnum: u16,
    shoff: u64,
    shnum: u16,
    shstrndx: u16,

    fn int(e: Elf, comptime T: type, off: u64) T {
        return std.mem.readInt(T, e.bytes[@intCast(off)..][0..@sizeOf(T)], .little);
    }
    fn parse(bytes: []const u8) !Elf {
        if (bytes.len < 64 or !std.mem.eql(u8, bytes[0..4], "\x7fELF") or bytes[4] != 2) return error.NotElf64;
        var e: Elf = .{ .bytes = bytes, .phoff = 0, .phnum = 0, .shoff = 0, .shnum = 0, .shstrndx = 0 };
        if (e.int(u16, 18) != 183) return error.NotAarch64;
        e.phoff = e.int(u64, 32);
        e.shoff = e.int(u64, 40);
        e.phnum = e.int(u16, 56);
        e.shnum = e.int(u16, 60);
        e.shstrndx = e.int(u16, 62);
        return e;
    }
    /// File bytes of the section named `name`, and its address.
    fn section(e: Elf, name: []const u8) ?struct { data: []const u8, addr: u64 } {
        if (e.shoff == 0 or e.shstrndx >= e.shnum) return null;
        const strs = e.shoff + @as(u64, e.shstrndx) * 64;
        const str_off = e.int(u64, strs + 24);
        for (0..e.shnum) |i| {
            const sh = e.shoff + i * 64;
            const n = e.int(u32, sh);
            const s = std.mem.sliceTo(e.bytes[@intCast(str_off + n)..], 0);
            if (!std.mem.eql(u8, s, name)) continue;
            const off = e.int(u64, sh + 24);
            const size = e.int(u64, sh + 32);
            if (off + size > e.bytes.len) return null;
            return .{ .data = e.bytes[@intCast(off)..][0..@intCast(size)], .addr = e.int(u64, sh + 16) };
        }
        return null;
    }
    /// The instruction word at virtual address `va` (from an executable PT_LOAD).
    fn word(e: Elf, va: u64) ?u32 {
        for (0..e.phnum) |i| {
            const ph = e.phoff + i * 56;
            if (e.int(u32, ph) != 1 or e.int(u32, ph + 4) & 1 == 0) continue;
            const off = e.int(u64, ph + 8);
            const vaddr = e.int(u64, ph + 16);
            const filesz = e.int(u64, ph + 32);
            if (va < vaddr or va + 4 > vaddr + filesz) continue;
            return e.int(u32, off + (va - vaddr));
        }
        return null;
    }
};

/// .eh_frame reader: every FDE's [pc_begin, pc_begin + pc_range).
fn functions(gpa: std.mem.Allocator, eh: []const u8, eh_addr: u64) !std.ArrayList(Fn) {
    var out: std.ArrayList(Fn) = .empty;
    var encs: std.AutoHashMapUnmanaged(usize, u8) = .empty;
    defer encs.deinit(gpa);
    var pos: usize = 0;
    while (pos + 8 <= eh.len) {
        var len: u64 = std.mem.readInt(u32, eh[pos..][0..4], .little);
        var hdr: usize = 4;
        if (len == 0xffff_ffff) {
            len = std.mem.readInt(u64, eh[pos + 4 ..][0..8], .little);
            hdr = 12;
        }
        if (len == 0) break;
        const start = pos + hdr;
        const end = start + @as(usize, @intCast(len));
        if (end > eh.len) break;
        const id = std.mem.readInt(u32, eh[start..][0..4], .little);
        var r = Reader{ .b = eh[0..end], .p = start + 4 };
        if (id == 0) {
            // CIE: version, augmentation, alignments, return register, augmentation data.
            const ver = r.byte();
            const aug = r.str();
            _ = r.uleb();
            _ = r.sleb();
            if (ver == 1) _ = r.byte() else _ = r.uleb();
            var enc: u8 = 0; // DW_EH_PE_absptr
            if (aug.len > 0 and aug[0] == 'z') {
                _ = r.uleb();
                for (aug[1..]) |ch| switch (ch) {
                    'R' => enc = r.byte(),
                    'L' => _ = r.byte(),
                    'P' => {
                        const pe = r.byte();
                        _ = r.ptr(pe, eh_addr);
                    },
                    else => {},
                };
            }
            try encs.put(gpa, pos, enc);
        } else {
            const cie = start - @as(usize, id);
            const enc = encs.get(cie) orelse 0;
            const lo = r.ptr(enc, eh_addr);
            const range = r.ptr(enc & 0x0f, eh_addr);
            if (lo != 0 and range != 0) try out.append(gpa, .{ .lo = lo, .hi = lo + range });
        }
        pos = end;
    }
    return out;
}

const Reader = struct {
    b: []const u8,
    p: usize,
    fn byte(r: *Reader) u8 {
        if (r.p >= r.b.len) return 0;
        r.p += 1;
        return r.b[r.p - 1];
    }
    fn str(r: *Reader) []const u8 {
        const s = std.mem.sliceTo(r.b[r.p..], 0);
        r.p += s.len + 1;
        return s;
    }
    fn uleb(r: *Reader) u64 {
        var v: u64 = 0;
        var sh: u6 = 0;
        while (true) {
            const b = r.byte();
            v |= @as(u64, b & 0x7f) << sh;
            if (b & 0x80 == 0 or sh >= 57) return v;
            sh += 7;
        }
    }
    fn sleb(r: *Reader) i64 {
        var v: i64 = 0;
        var sh: u6 = 0;
        while (true) {
            const b = r.byte();
            v |= @as(i64, b & 0x7f) << sh;
            sh += 7;
            if (b & 0x80 == 0) {
                if (sh < 63 and b & 0x40 != 0) v |= @as(i64, -1) << sh;
                return v;
            }
            if (sh >= 63) return v;
        }
    }
    fn fixed(r: *Reader, comptime T: type) T {
        if (r.p + @sizeOf(T) > r.b.len) return 0;
        const v = std.mem.readInt(T, r.b[r.p..][0..@sizeOf(T)], .little);
        r.p += @sizeOf(T);
        return v;
    }
    /// A DW_EH_PE-encoded pointer (pcrel against the .eh_frame address).
    fn ptr(r: *Reader, enc: u8, eh_addr: u64) u64 {
        if (enc == 0xff) return 0;
        const at = eh_addr + r.p;
        const v: u64 = switch (enc & 0x0f) {
            0x00 => r.fixed(u64),
            0x01 => r.uleb(),
            0x02 => r.fixed(u16),
            0x03 => r.fixed(u32),
            0x04 => r.fixed(u64),
            0x09 => @bitCast(r.sleb()),
            0x0a => @bitCast(@as(i64, r.fixed(i16))),
            0x0b => @bitCast(@as(i64, r.fixed(i32))),
            0x0c => r.fixed(u64),
            else => 0,
        };
        return if (enc & 0x70 == 0x10) at +% v else v;
    }
};

/// The target of a direct branch (B, BL, B.cond, CBZ, TBZ and their forms).
fn directTarget(o: ops.Op) ?u64 {
    return switch (o.h) {
        .bcond, .cbz, .tbz, .b, .bl, .bcond_x, .cbz_x, .tbz_x, .b_f, .bl_f => o.imm,
        else => null,
    };
}

const Kind = enum { inline_, generic, handback };

fn kindOf(o: ops.Op) Kind {
    if (emit.family(o.h) != .none) return if (emit.supported(o)) .inline_ else .handback;
    // `generic`: the inline fast paths, else a call of the interpreter.
    if (emit.inlineGeneric(o)) return .inline_;
    return .generic;
}

pub fn main(init: std.process.Init) !u8 {
    const io = init.io;
    const gpa = init.gpa;
    const args = try init.minimal.args.toSlice(init.arena.allocator());
    var out: std.ArrayList(u8) = .empty;
    defer out.deinit(gpa);
    if (args.len < 2) {
        std.Io.File.stderr().writeStreamingAll(io, "usage: kwemu-a64-aotscan file.elf [more.elf ...]\n") catch {};
        return 2;
    }
    for (args[1..]) |path| {
        const bytes = std.Io.Dir.cwd().readFileAlloc(io, path, gpa, .limited(1 << 31)) catch |err| {
            try out.print(gpa, "{s}: {s}\n", .{ path, @errorName(err) });
            continue;
        };
        defer gpa.free(bytes);
        const e = Elf.parse(bytes) catch |err| {
            try out.print(gpa, "{s}: {s}\n", .{ path, @errorName(err) });
            continue;
        };
        const eh = e.section(".eh_frame") orelse {
            try out.print(gpa, "{s}: no .eh_frame\n", .{path});
            continue;
        };
        var fns = try functions(gpa, eh.data, eh.addr);
        defer fns.deinit(gpa);

        var n_insn: u64 = 0;
        var n_block: u64 = 0;
        var by_kind = [_]u64{0} ** 3;
        var generic_by: std.AutoHashMapUnmanaged(decode.Group, u64) = .empty;
        defer generic_by.deinit(gpa);
        var starts: std.AutoHashMapUnmanaged(u64, void) = .empty;
        defer starts.deinit(gpa);
        var big: u64 = 0;
        for (fns.items) |f| {
            starts.clearRetainingCapacity();
            try starts.put(gpa, f.lo, {});
            // First pass: block starts (direct branch targets inside f, and after every end).
            var pc = f.lo;
            while (pc < f.hi) : (pc += 4) {
                const w = e.word(pc) orelse break;
                const d = ops.decode(w, pc);
                if (d.ends) {
                    try starts.put(gpa, pc + 4, {});
                    if (directTarget(d.op)) |t| if (t >= f.lo and t < f.hi) try starts.put(gpa, t, {});
                }
            }
            pc = f.lo;
            var nb: u64 = 0;
            while (pc < f.hi) : (pc += 4) {
                const w = e.word(pc) orelse break;
                if (starts.contains(pc)) nb += 1;
                const d = ops.decode(w, pc);
                n_insn += 1;
                const k = kindOf(d.op);
                by_kind[@intFromEnum(k)] += 1;
                if (k == .generic) {
                    const g = try generic_by.getOrPut(gpa, decode.route(w));
                    if (!g.found_existing) g.value_ptr.* = 0;
                    g.value_ptr.* += 1;
                }
            }
            n_block += nb;
            if (nb > 48) big += 1;
        }
        const pct = struct {
            fn f(a: u64, b: u64) f64 {
                return if (b == 0) 0 else 100.0 * @as(f64, @floatFromInt(a)) / @as(f64, @floatFromInt(b));
            }
        }.f;
        try out.print(gpa, "{s}\n  functions {d} (more than 48 blocks: {d}), instructions {d}, blocks {d} ({d:.1} insns/block)\n", .{ path, fns.items.len, big, n_insn, n_block, if (n_block == 0) 0 else @as(f64, @floatFromInt(n_insn)) / @as(f64, @floatFromInt(n_block)) });
        try out.print(gpa, "  inline {d:.1}%, generic calls {d:.1}%, handed back {d:.1}%\n", .{ pct(by_kind[0], n_insn), pct(by_kind[1], n_insn), pct(by_kind[2], n_insn) });
        var it = generic_by.iterator();
        try out.print(gpa, "  generic by group:", .{});
        while (it.next()) |g| try out.print(gpa, " {s}={d:.1}%", .{ @tagName(g.key_ptr.*), pct(g.value_ptr.*, n_insn) });
        try out.print(gpa, "\n", .{});
    }
    try std.Io.File.stdout().writeStreamingAll(io, out.items);
    return 0;
}
