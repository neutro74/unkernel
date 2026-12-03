// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// The folder every Veil machine shares (~/Shared in each): a 9p file system
// (createKernel's mounts) over this origin's OPFS, whose files a worker
// reads and writes (shared-worker.ts). Machines running at once, in other
// frames or tabs, see each other's changes within a second (the 9p mount's
// attribute cache): no guest caches a file's data (version 0), as another
// machine may have changed it.
import { FsError, type Fs, type FsAttr, type FsFile, type FsOpenFlags } from "../sdk.ts";

export function sharedFs(): Fs {
	const w = new Worker(new URL("./shared-worker.ts", import.meta.url), { type: "module", name: "veil-shared" });
	let next = 1;
	const waiting = new Map<number, [(v: unknown) => void, (e: unknown) => void]>();
	w.onmessage = (ev: MessageEvent<{ id: number; value?: unknown; error?: string }>) => {
		const p = waiting.get(ev.data.id);
		if (!p) return;
		waiting.delete(ev.data.id);
		if (ev.data.error) p[1](new FsError(ev.data.error));
		else p[0](ev.data.value);
	};
	const call = <T>(op: string, path: string, more: Record<string, unknown> = {}, transfer: Transferable[] = []): Promise<T> =>
		new Promise((resolve, reject) => {
			const id = next++;
			waiting.set(id, [resolve as (v: unknown) => void, reject]);
			w.postMessage({ id, op, path, ...more }, transfer);
		});

	const attr = async (path: string): Promise<FsAttr> => {
		const s = await call<{ type: "file" | "dir"; size?: number; mtime?: number }>("stat", path);
		return s.type === "dir" ? { type: "dir", mode: 0o755 } : { type: "file", mode: 0o644, size: s.size, mtimeMs: s.mtime, ctimeMs: s.mtime, version: 0 };
	};

	const file = (path: string, writable: boolean): FsFile => ({
		read: (offset, length) => call<Uint8Array>("read", path, { off: offset, len: length }),
		...(writable ? {
			write: (offset: number, data: Uint8Array) => {
				const copy = data.slice();
				return call<number>("write", path, { off: offset, data: copy }, [copy.buffer]);
			},
		} : {}),
		getattr: () => attr(path),
		setattr: async (a) => { if (a.size !== undefined) await call("truncate", path, { size: a.size }); },
		fsync: () => call("flush", path),
	});

	return {
		getattr: attr,
		readdir: async (path) => (await call<{ name: string; type: "file" | "dir" }[]>("list", path)).map((e) => ({ name: e.name, type: e.type })),
		open: async (path, flags: FsOpenFlags) => {
			const a = await attr(path);
			if (a.type === "dir") throw new FsError("EISDIR");
			if (flags.truncate && flags.write) await call("truncate", path, { size: 0 });
			return file(path, true);
		},
		create: async (path) => {
			await call("create", path);
			return file(path, true);
		},
		mkdir: (path) => call("mkdir", path),
		remove: (path, dir) => call("remove", path, { dir }),
		rename: (from, to) => call("rename", from, { to }),
		setattr: async (path, a) => { if (a.size !== undefined) await call("truncate", path, { size: a.size }); },
		statfs: async () => {
			const u = await call<{ quota: number; usage: number }>("usage", "/");
			const blocks = Math.floor(u.quota / 4096);
			return { bsize: 4096, blocks, bfree: Math.max(0, blocks - Math.ceil(u.usage / 4096)) };
		},
		close: () => w.terminate(),
	};
}
