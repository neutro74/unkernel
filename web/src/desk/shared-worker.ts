// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// The shared folder's files (shared-fs.ts), in this origin's OPFS under
// veil-shared/: a dedicated worker, as OPFS's synchronous access handles
// (positional reads and writes, no copy per write) exist only in one. Each
// is opened "readwrite-unsafe" where the browser has it, so every machine
// that has the folder mounted, in any frame or tab, reads and writes the
// same file at once; else one at a time.
// The worker-only OPFS handle, typed here (the page's lib is the DOM's).
type SyncHandle = { read(b: Uint8Array, o: { at: number }): number; write(b: Uint8Array, o: { at: number }): number; truncate(n: number): void; getSize(): number; flush(): void; close(): void };
type Req = { id: number; op: string; path: string; to?: string; off?: number; len?: number; size?: number; data?: Uint8Array; dir?: boolean };

const ROOT = "veil-shared";
let rootP: Promise<FileSystemDirectoryHandle> | null = null;
const root = () => (rootP ??= navigator.storage.getDirectory().then((r) => r.getDirectoryHandle(ROOT, { create: true })));

class Err extends Error {
	code: string;
	constructor(code: string) {
		super(code);
		this.code = code;
	}
}

const parts = (p: string) => p.split("/").filter(Boolean);

async function dirOf(path: string, create = false): Promise<FileSystemDirectoryHandle> {
	let d = await root();
	for (const n of parts(path)) {
		try {
			d = await d.getDirectoryHandle(n, { create });
		} catch (e) {
			throw map(e);
		}
	}
	return d;
}

function split(path: string): [string, string] {
	const p = parts(path);
	if (!p.length) throw new Err("EINVAL");
	return ["/" + p.slice(0, -1).join("/"), p[p.length - 1]!];
}

function map(e: unknown): Err {
	if (e instanceof Err) return e;
	const n = (e as DOMException)?.name;
	if (n === "NotFoundError") return new Err("ENOENT");
	if (n === "TypeMismatchError") return new Err("ENOTDIR");
	if (n === "InvalidModificationError") return new Err("ENOTEMPTY");
	if (n === "NoModificationAllowedError") return new Err("EBUSY");
	if (n === "QuotaExceededError") return new Err("ENOSPC");
	if (n === "TypeError") return new Err("EINVAL");
	return new Err("EIO");
}

type Entry = { kind: "file"; h: FileSystemFileHandle } | { kind: "dir"; h: FileSystemDirectoryHandle };
async function entry(path: string): Promise<Entry> {
	if (!parts(path).length) return { kind: "dir", h: await root() };
	const [dir, name] = split(path);
	const d = await dirOf(dir);
	try {
		return { kind: "file", h: await d.getFileHandle(name) };
	} catch (e) {
		if ((e as DOMException).name !== "TypeMismatchError") throw map(e);
	}
	return { kind: "dir", h: await d.getDirectoryHandle(name) };
}

// Open access handles by path, closed a moment after the last use (so a browser without "readwrite-unsafe" lets
// another machine have the file soon), and the time each was last written (a handle can't say).
const handles = new Map<string, { a: Promise<SyncHandle>; timer: ReturnType<typeof setTimeout> | 0 }>();
const written = new Map<string, number>();

function access(path: string, h?: FileSystemFileHandle): Promise<SyncHandle> {
	let o = handles.get(path);
	if (!o) {
		const a = (async () => {
			const fh = h ?? ((await entry(path)) as Entry & { kind: "file" }).h;
			if (!(fh instanceof FileSystemFileHandle)) throw new Err("EISDIR");
			const sync = fh as unknown as { createSyncAccessHandle(o?: { mode: string }): Promise<SyncHandle> };
			const create = (o?: { mode: string }) => sync.createSyncAccessHandle(o);
			try {
				return await create({ mode: "readwrite-unsafe" });
			} catch {
				try {
					return await create();
				} catch (e) {
					throw map(e);
				}
			}
		})();
		o = { a, timer: 0 };
		handles.set(path, o);
		a.catch(() => handles.delete(path));
	}
	if (o.timer) clearTimeout(o.timer);
	const mine = o;
	mine.timer = setTimeout(() => {
		if (handles.get(path) !== mine) return;
		handles.delete(path);
		void mine.a.then((x) => x.close(), () => {});
	}, 1500);
	return o.a;
}

async function drop(path: string): Promise<void> {
	for (const [p, o] of handles) {
		if (p !== path && !p.startsWith(path + "/")) continue;
		handles.delete(p);
		if (o.timer) clearTimeout(o.timer);
		await o.a.then((x) => x.close(), () => {});
	}
}

async function copyTree(from: FileSystemDirectoryHandle, to: FileSystemDirectoryHandle): Promise<void> {
	for await (const [name, h] of (from as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
		if (h.kind === "file") {
			const w = await (await to.getFileHandle(name, { create: true })).createWritable();
			await w.write(await (h as FileSystemFileHandle).getFile());
			await w.close();
		} else await copyTree(h as FileSystemDirectoryHandle, await to.getDirectoryHandle(name, { create: true }));
	}
}

const ops: Record<string, (r: Req) => Promise<unknown>> = {
	async stat({ path }) {
		const e = await entry(path);
		if (e.kind === "dir") return { type: "dir" };
		const o = handles.get(path);
		if (o) {
			const a = await o.a;
			return { type: "file", size: a.getSize(), mtime: written.get(path) ?? Date.now() };
		}
		const f = await e.h.getFile().catch(() => null);
		if (f) return { type: "file", size: f.size, mtime: Math.max(f.lastModified, written.get(path) ?? 0) };
		const a = await access(path, e.h);
		return { type: "file", size: a.getSize(), mtime: written.get(path) ?? Date.now() };
	},
	async list({ path }) {
		const d = await dirOf(path);
		const out: { name: string; type: string }[] = [];
		for await (const [name, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) out.push({ name, type: h.kind === "file" ? "file" : "dir" });
		return out;
	},
	async read({ path, off, len }) {
		const a = await access(path);
		const size = a.getSize();
		const n = Math.max(0, Math.min(len!, size - off!));
		const buf = new Uint8Array(n);
		if (n) a.read(buf, { at: off! });
		return buf;
	},
	async write({ path, off, data }) {
		const a = await access(path);
		const n = a.write(data!, { at: off! });
		written.set(path, Date.now());
		return n;
	},
	async truncate({ path, size }) {
		const a = await access(path);
		a.truncate(size!);
		written.set(path, Date.now());
	},
	async flush({ path }) {
		(await access(path)).flush();
	},
	async create({ path }) {
		const [dir, name] = split(path);
		const d = await dirOf(dir);
		const exists = await d.getFileHandle(name).then(() => true, (e) => (e as DOMException).name === "TypeMismatchError");
		if (exists) throw new Err("EEXIST");
		await access(path, await d.getFileHandle(name, { create: true }));
		written.set(path, Date.now());
	},
	async mkdir({ path }) {
		const [dir, name] = split(path);
		const d = await dirOf(dir);
		const exists = await d.getDirectoryHandle(name).then(() => true, (e) => (e as DOMException).name === "TypeMismatchError");
		if (exists) throw new Err("EEXIST");
		await d.getDirectoryHandle(name, { create: true });
	},
	async remove({ path, dir }) {
		const [parent, name] = split(path);
		const d = await dirOf(parent);
		const e = await entry(path);
		if (dir && e.kind !== "dir") throw new Err("ENOTDIR");
		if (!dir && e.kind === "dir") throw new Err("EISDIR");
		await drop(path);
		written.delete(path);
		try {
			await d.removeEntry(name);
		} catch (x) {
			throw map(x);
		}
	},
	async rename({ path, to }) {
		const [fromDir, fromName] = split(path);
		const [toDir, toName] = split(to!);
		const e = await entry(path);
		const target = await dirOf(toDir);
		await drop(path);
		await drop(to!);
		const replaced = await entry(to!).catch(() => null);
		if (replaced) {
			if (replaced.kind === "dir" && e.kind !== "dir") throw new Err("EISDIR");
			if (replaced.kind !== "dir" && e.kind === "dir") throw new Err("ENOTDIR");
			await target.removeEntry(toName).catch((x) => { throw map(x); });
		}
		const move = (e.h as unknown as { move?: (d: FileSystemDirectoryHandle, n: string) => Promise<void> }).move;
		try {
			if (!move) throw new Error("no move");
			await move.call(e.h, target, toName);
		} catch {
			if (e.kind === "file") {
				const w = await (await target.getFileHandle(toName, { create: true })).createWritable();
				await w.write(await e.h.getFile());
				await w.close();
			} else await copyTree(e.h, await target.getDirectoryHandle(toName, { create: true }));
			await (await dirOf(fromDir)).removeEntry(fromName, { recursive: true });
		}
		const t = written.get(path);
		written.delete(path);
		if (t) written.set(to!, t);
	},
	async usage() {
		const est = await navigator.storage.estimate();
		return { quota: est.quota ?? 0, usage: est.usage ?? 0 };
	},
};

self.onmessage = async (ev: MessageEvent<Req>) => {
	const r = ev.data;
	try {
		const value = await ops[r.op]!(r);
		const transfer = value instanceof Uint8Array ? [value.buffer as ArrayBuffer] : [];
		(self as unknown as Worker).postMessage({ id: r.id, value }, transfer);
	} catch (e) {
		(self as unknown as Worker).postMessage({ id: r.id, error: map(e).code });
	}
};
