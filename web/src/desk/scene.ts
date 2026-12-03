// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// The guest's Wayland apps as plain data for the desktop: wland's engine
// (no view, no DOM) reports surfaces, commits, titles and requests; this
// keeps each surface's pixels in a texture of the renderer and each
// toplevel as a Win the window manager places. Positions here are in
// logical px; a surface's x, y is from its window's root surface origin.
import { ROLE_CURSOR, ROLE_NONE, ROLE_TOPLEVEL, stackOrder, type CommitEvent, type Engine, type Event } from "wland/engine";
import type { Renderer, Swizzle, Tex } from "./gl.ts";

export interface Surf {
	conn: number;
	surface: number;
	role: number;
	root: number;
	parent: number;
	z: number;
	seq: number;
	x: number;
	y: number;
	lw: number;
	lh: number;
	tex: Tex | null;
	swizzle: Swizzle;
	region: Int32Array | null;
}

export interface Win {
	key: string;
	conn: number;
	surface: number;
	title: string;
	appId: string;
	/** Window geometry within the root surface (the app's frame without its shadows). */
	geo: { x: number; y: number; width: number; height: number };
	decorated: boolean;
	maximized: boolean;
	fullscreen: boolean;
	minimized: boolean;
	mapped: boolean;
	/** Where the window's geometry box is on the output, set by the WM. */
	x: number;
	y: number;
	minW: number;
	minH: number;
	/** The order windows mapped in: the taskbar's order. */
	order: number;
}

export interface SceneHooks {
	map(w: Win): void;
	unmap(w: Win): void;
	changed(w: Win | null): void;
	move(w: Win): void;
	resize(w: Win, edges: number): void;
	maximize(w: Win, on: boolean): void;
	fullscreen(w: Win, on: boolean): void;
	minimize(w: Win, on: boolean): void;
	cursor(css: string): void;
}

const k = (conn: number, surface: number) => `${conn}:${surface}`;

export class Scene {
	engine: Engine | null = null;
	readonly surfs = new Map<string, Surf>();
	readonly wins = new Map<string, Win>();
	private seq = 0;
	private order = 0;

	private r: Renderer;
	private hooks: SceneHooks;

	constructor(r: Renderer, hooks: SceneHooks) {
		this.r = r;
		this.hooks = hooks;
	}

	win(conn: number, surface: number): Win | undefined {
		return this.wins.get(k(conn, surface));
	}

	/** A window's surfaces, bottom to top, as Wayland stacks them. */
	/** A window the desktop draws itself (conn -1, no client): one surface, `tex` at width × height. */
	adopt(surface: number, appId: string, title: string, width: number, height: number, tex: Tex): Win {
		const s = this.surf(-1, surface);
		Object.assign(s, { role: ROLE_TOPLEVEL, root: surface, parent: 0, x: 0, y: 0, lw: width, lh: height, tex });
		const w = this.ensureWin(-1, surface);
		Object.assign(w, { appId, title, decorated: true, geo: { x: 0, y: 0, width, height }, mapped: true, order: this.order++ });
		this.hooks.map(w);
		return w;
	}

	/** Closes an adopted window; its texture stays the caller's. */
	release(w: Win): void {
		if (!this.wins.has(w.key)) return;
		this.wins.delete(w.key);
		this.hooks.unmap(w);
		this.surfs.delete(k(-1, w.surface));
	}

	stack(w: Win): Surf[] {
		const nodes = [...this.surfs.values()].filter((s) => s.conn === w.conn && s.root === w.surface && s.role !== ROLE_CURSOR && s.role !== ROLE_NONE);
		return stackOrder(nodes, w.surface);
	}

	private surf(conn: number, surface: number): Surf {
		let s = this.surfs.get(k(conn, surface));
		if (!s) {
			s = { conn, surface, role: 0, root: surface, parent: 0, z: 0, seq: this.seq++, x: 0, y: 0, lw: 0, lh: 0, tex: null, swizzle: 0, region: null };
			this.surfs.set(k(conn, surface), s);
		}
		return s;
	}

	private ensureWin(conn: number, surface: number): Win {
		let w = this.wins.get(k(conn, surface));
		if (!w) {
			w = { key: k(conn, surface), conn, surface, title: "", appId: "", geo: { x: 0, y: 0, width: 0, height: 0 }, decorated: false, maximized: false, fullscreen: false, minimized: false, mapped: false, x: 0, y: 0, minW: 0, minH: 0, order: 0 };
			this.wins.set(w.key, w);
		}
		return w;
	}

	private drop(s: Surf): void {
		const w = this.wins.get(k(s.conn, s.surface));
		if (w) {
			this.wins.delete(w.key);
			if (w.mapped) this.hooks.unmap(w);
		}
		if (s.tex) this.retire(s.tex);
		this.surfs.delete(k(s.conn, s.surface));
	}

	/** A texture freed a moment later: a closing window fades out with its last picture. */
	private retire(t: Tex): void {
		setTimeout(() => this.r.destroy(t), 400);
	}

	private commit(ev: CommitEvent): void {
		const s = this.surf(ev.conn, ev.surface);
		Object.assign(s, { role: ev.role, root: ev.root, parent: ev.parent ?? (ev.role === ROLE_TOPLEVEL ? 0 : ev.root), z: ev.z ?? 0, x: ev.x, y: ev.y, lw: ev.logicalWidth, lh: ev.logicalHeight });
		if (ev.format === "gpu") {
			if (ev.image) {
				s.tex ??= this.r.createTexture();
				this.r.upload(s.tex, ev.image as ImageBitmap, false);
				s.swizzle = 0;
			}
		} else if (ev.width > 0 && ev.height > 0) {
			s.tex ??= this.r.createTexture();
			this.r.uploadDamage(s.tex, ev.width, ev.height, ev.pixels, ev.damage, ev.format === "rgba" ? 0 : ev.stride);
			s.swizzle = ev.format === "bgrx" ? 2 : ev.format === "bgra" ? 1 : 0;
		}
		if (ev.role === ROLE_TOPLEVEL) {
			const w = this.ensureWin(ev.conn, ev.surface);
			if (ev.geometry.width > 0) w.geo = { ...ev.geometry };
			else w.geo = { x: 0, y: 0, width: ev.logicalWidth, height: ev.logicalHeight };
			w.maximized = ev.maximized;
			w.fullscreen = ev.fullscreen;
			w.minimized = ev.minimized;
			if (!w.mapped && ev.width > 0) {
				w.mapped = true;
				w.order = this.order++;
				this.hooks.map(w);
			}
		}
		this.hooks.changed(null);
	}

	handle(ev: Event): void {
		switch (ev.type) {
			case "surface": {
				const s = this.surf(ev.conn, ev.surface);
				Object.assign(s, { role: ev.role, root: ev.root, parent: ev.parent ?? s.parent, z: ev.z ?? s.z });
				if (ev.role === ROLE_NONE) {
					const w = this.wins.get(k(ev.conn, ev.surface));
					if (w?.mapped) {
						w.mapped = false;
						this.wins.delete(w.key);
						this.hooks.unmap(w);
					}
					if (s.tex) { this.retire(s.tex); s.tex = null; }
				}
				this.hooks.changed(null);
				break;
			}
			case "commit": this.commit(ev); break;
			case "destroy": {
				const s = this.surfs.get(k(ev.conn, ev.surface));
				if (s) this.drop(s);
				this.hooks.changed(null);
				break;
			}
			case "position": {
				const s = this.surfs.get(k(ev.conn, ev.surface));
				if (s) Object.assign(s, { x: ev.x, y: ev.y, ...(ev.z !== undefined ? { z: ev.z } : {}) });
				this.hooks.changed(null);
				break;
			}
			case "disconnect":
				for (const s of [...this.surfs.values()]) if (s.conn === ev.conn) this.drop(s);
				this.hooks.changed(null);
				break;
			case "close":
				for (const s of [...this.surfs.values()]) this.drop(s);
				this.hooks.changed(null);
				break;
			case "title": { const w = this.ensureWin(ev.conn, ev.surface); w.title = ev.title; this.hooks.changed(w); break; }
			case "app-id": { const w = this.ensureWin(ev.conn, ev.surface); w.appId = ev.appId; this.hooks.changed(w); break; }
			case "decoration": { const w = this.ensureWin(ev.conn, ev.surface); w.decorated = ev.decorated; this.hooks.changed(w); break; }
			case "size-limits": { const w = this.ensureWin(ev.conn, ev.surface); w.minW = ev.minW; w.minH = ev.minH; break; }
			case "input-region": { const s = this.surf(ev.conn, ev.surface); s.region = ev.region; break; }
			case "move": { const w = this.wins.get(k(ev.conn, ev.surface)); if (w) this.hooks.move(w); break; }
			case "resize": { const w = this.wins.get(k(ev.conn, ev.surface)); if (w) this.hooks.resize(w, ev.edges); break; }
			case "maximize": { const w = this.wins.get(k(ev.conn, ev.surface)); if (w) { w.maximized = ev.maximized; this.hooks.maximize(w, ev.maximized); } break; }
			case "fullscreen": { const w = this.wins.get(k(ev.conn, ev.surface)); if (w) { w.fullscreen = ev.fullscreen; this.hooks.fullscreen(w, ev.fullscreen); } break; }
			case "minimize": { const w = this.wins.get(k(ev.conn, ev.surface)); if (w) { w.minimized = ev.minimized; this.hooks.minimize(w, ev.minimized); } break; }
			case "cursor": this.hooks.cursor(ev.surface ? "default" : ev.cursor || "default"); break;
		}
	}
}
