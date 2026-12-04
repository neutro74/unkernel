// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// VeilOS's desktop: the window manager. The guest's apps are textures
// (scene.ts) drawn with their frames into one canvas; everything around
// them (the dock, the launcher, quick settings, menus, notifications,
// Settings) is the shell (shell/, Svelte, in Veil's own components), which
// this keeps current through shell/state.svelte.ts and which asks it for
// things through `act`.
//
// Windows open in the middle, snap to the screen's edges (half screen) and
// top (maximized), and minimize into their dock entry. Alt is the
// desktop's key: tapped alone it opens the launcher; with Tab it switches
// windows, with the arrows it snaps, maximizes and minimizes, with F4 it
// closes, and Alt+drag moves a window from anywhere in it (Alt+right-drag
// resizes).
import { EDGE_BOTTOM, EDGE_LEFT, EDGE_RIGHT, EDGE_TOP, ROLE_POPUP, inRegion, type Engine } from "wland/engine";
import { appFor, search, type App } from "./apps.ts";
import type { Renderer, Swizzle, Tex } from "./gl.ts";
import { EVDEV } from "./keys.ts";
import { onPref, prefs } from "./prefs.svelte.ts";
import { Scene, type Surf, type Win } from "./scene.ts";
import * as L from "lucide";
import { bitmapUrl, glyphSvg, hasVeilIcon, veilIconBitmap, veilIconUrl } from "./shell/icons.ts";
import { act, closePopovers, openMenu, shell, type DockItem, type MenuItem, type Sheet } from "./shell/state.svelte.ts";
import { C, fit, font, glyph, Layer, rgba, wallpaper, type Glyph } from "./ui.ts";

/** The taskbar along the bottom: windows maximize above it. */
export const DOCK = 52;
const TITLE = 40;
const RADIUS = 12;
const GRIP = 6;
const BTN: Record<number, number> = { 0: 0x110, 1: 0x112, 2: 0x111, 3: 0x113, 4: 0x114 };
const PINS_KEY = "veil-desk-pins";
const DEFAULT_PINS = ["chromium", "thunar", "foot", "org.xfce.mousepad", "veil-store", "veil-settings"];

type Ctx = OffscreenCanvasRenderingContext2D;
const svg = (n: L.IconNode) => glyphSvg(n, 16);
type Rect = { x: number; y: number; w: number; h: number };
type Drag =
	| { kind: "move"; win: Win; dx: number; dy: number; moved: boolean }
	| { kind: "resize"; win: Win; edges: number; sx: number; sy: number; w: number; h: number; right: number; bottom: number };
type Entry = { key: string; app?: App; wins: Win[]; title: string };

/** An app the desktop draws itself, in a window of its own (the Store): its content is a canvas the desktop uploads. */
export interface ShellApp {
	readonly size: { w: number; h: number; minW: number; minH: number };
	title(): string;
	/** Draws the content, `w` × `h` logical px. */
	draw(g: Ctx, w: number, h: number, t: number): void;
	/** The pointer in the content; returns the CSS cursor. */
	pointer(kind: "move" | "down" | "up" | "leave", x: number, y: number, button: number): string;
	wheel(dy: number, x: number, y: number): void;
	key(ev: KeyboardEvent): void;
	/** Something is moving: draw every frame. */
	animating(t: number): boolean;
	/** Set by the desktop: the content changed. */
	invalidate: () => void;
	closed?(): void;
}

export interface DesktopHooks {
	launch(app: App): void;
	run(cmd: string, terminal?: boolean): void;
	power(what: "restart" | "shutdown"): void;
	log(line: string): void;
	/** The page this desktop is framed in (Veil), when there is one: its menu, back to its list, full screen, restart, off. */
	host?(cmd: HostCmd): void;
}

export type HostCmd = "shards" | "machines" | "fullscreen" | "restart" | "off";

const inside = (r: Rect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
const now = () => Math.floor(performance.now());
/** 0..1 eased out (cubic): fast, then settling. */
const ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const OPEN_MS = 240, CLOSE_MS = 170, MIN_MS = 280, POP_MS = 140, MORPH_MS = 280;

/** A closed window's last picture, fading out. */
interface Ghost {
	t0: number;
	frame: Rect;
	title: Layer | null;
	rad: number;
	parts: { tex: Tex; x: number; y: number; w: number; h: number; swizzle: Swizzle; root: boolean }[];
}

export class Desktop {
	readonly scene: Scene;
	engine: Engine | null = null;
	/** The guest's apps and the desktop's own (shell apps), for the menu and the taskbar. */
	get apps(): App[] { return [...this.guestApps, ...[...this.shellApps.values()].map((x) => x.app), ...this.sheets.keys()]; }
	set apps(a: App[]) { this.guestApps = a; this.redraw(); }
	private guestApps: App[] = [];
	private shellApps = new Map<string, { app: App; make: () => ShellApp }>();
	/** Apps that are the shell's sheets (Settings): opening one shows it over the desktop. */
	private sheets = new Map<App, Exclude<Sheet, null>>();
	private shellWins = new Map<string, { app: ShellApp; win: Win; layer: Layer }>();
	private shellSeq = 0;
	icons = new Map<string, ImageBitmap | null>();
	online = true;
	userName = "user";
	/** Terminal only: no taskbar or menu, each window full screen, and a terminal again when the last one closes. */
	kiosk = false;
	/** The framing page shows this machine full screen. */
	hostFull = false;

	private W = 0;
	private H = 0;
	private dpr = 1;
	private dirty = true;
	private z: Win[] = [];
	private focus: Win | null = null;
	private wall: Tex | null = null;
	private switchLayer: Layer;
	private titles = new Map<string, Layer>();
	/** The title bar button under the pointer ("t:KEY:PART"). */
	private hover = "";
	private ptr = { x: -1, y: -1 };
	private entered: Surf | null = null;
	private grab: { surf: Surf; buttons: number } | null = null;
	private drag: Drag | null = null;
	private snap: { rect: Rect; edges: number } | null = null;
	private saved = new Map<string, Rect>();
	private tiled = new Map<string, number>();
	private sentPos = new Map<string, string>();
	private fade = new Map<string, number>();
	private switcher: { list: Win[]; i: number } | null = null;
	private ghosts: Ghost[] = [];
	private minAnim = new Map<string, { t0: number; on: boolean }>();
	/** Maximize, fullscreen and tiling: the window grows or shrinks from `from` to where it is now, once its new size arrives (t0). */
	private morphs = new Map<string, { from: Rect; gw: number; gh: number; req: number; t0: number | null; full: boolean; unfull: boolean }>();
	/** Each window as last drawn: its frame on screen, and its size then. */
	private shown = new Map<string, { f: Rect; gw: number; gh: number }>();
	/** Apps started and not yet showing a window: the busy cursor, and a pulsing taskbar entry. */
	private launching = new Map<string, { app: App; t0: number }>();
	/** Icons as the shell shows them (URLs), and the frames' bitmaps of VeilOS's own icons. */
	private iconUrls = new Map<string, string>();
	private veilBitmaps = new Map<string, ImageBitmap>();
	private veilPending = new Set<string>();
	private syncQueued = false;
	private switchT0 = 0;
	private alt = { down: false, sent: false, used: false };
	private keysSent = new Map<number, number>();
	private pins: string[];
	private lastClick = { t: 0, key: "" };
	private cursor = "default";

	private r: Renderer;
	private canvas: HTMLCanvasElement;
	private hooks: DesktopHooks;

	constructor(r: Renderer, canvas: HTMLCanvasElement, hooks: DesktopHooks) {
		this.r = r;
		this.canvas = canvas;
		this.hooks = hooks;
		this.switchLayer = new Layer(r);
		this.pins = JSON.parse(localStorage.getItem(PINS_KEY) ?? "null") ?? DEFAULT_PINS;
		shell.pins = this.pins;
		onPref((k) => { if (k === "wallpaper") this.paintWall(); this.redraw(); });
		this.wire();
		this.scene = new Scene(r, {
			map: (w) => this.mapped(w),
			unmap: (w) => this.unmapped(w),
			changed: (w) => { if (w) this.titles.get(w.key) && (this.titles.get(w.key)!.dirty = true); this.sync(); this.dirty = true; },
			move: (w) => this.beginMove(w, true),
			resize: (w, edges) => this.beginResize(w, edges),
			maximize: (w, on) => this.maximized(w, on),
			fullscreen: (w, on) => {
				this.morph(w, on ? "full" : "unfull");
				if (on) { this.saveRect(w); this.place(w); } else this.restoreRect(w);
				this.dirty = true;
				this.sync();
			},
			minimize: (w, on) => { this.minAnim.set(w.key, { t0: performance.now(), on }); if (on && this.focus === w) this.focusTop(w); if (!on) this.raise(w); this.dirty = true; this.sync(); },
			cursor: (c) => this.setCursor(c),
		});
		this.listen();
		setInterval(() => { shell.clock = Date.now(); }, 5_000);
	}

	// ---- geometry

	private work(): Rect {
		return { x: 0, y: 0, w: this.W, h: this.H - (this.kiosk ? 0 : DOCK) };
	}

	private frame(w: Win): Rect {
		const t = w.decorated && !w.fullscreen ? TITLE : 0;
		return { x: w.x, y: w.y - t, w: w.geo.width, h: w.geo.height + t };
	}

	/** Starts a morph from where the window is on screen now (mid-animation included); fullscreen's also fades the black behind it. */
	private morph(w: Win, kind?: "full" | "unfull"): void {
		const on = this.shown.get(w.key);
		if (!on || this.drag?.win === w || w.minimized || !this.z.includes(w)) return;
		this.morphs.set(w.key, { from: on.f, gw: on.gw, gh: on.gh, req: performance.now(), t0: null, full: kind === "full", unfull: kind === "unfull" });
		this.dirty = true;
	}

	private maximized(w: Win, on: boolean): void {
		this.morph(w);
		if (on) this.saveRect(w);
		else this.restoreRect(w);
		this.place(w);
		if (w.conn < 0 && on) { const a = this.work(); this.shellResize(w, a.w, a.h - TITLE); }
	}

	// ---- window operations: the client's (through the compositor) or, for the desktop's own windows, done here

	private wmMaximize(w: Win, on: boolean): void {
		if (w.conn >= 0) { this.engine?.setMaximized(w.conn, w.surface, on); return; }
		if (w.maximized === on) return;
		w.maximized = on;
		this.maximized(w, on);
	}

	private wmMinimize(w: Win, on: boolean): void {
		if (w.conn >= 0) { this.engine?.setMinimized(w.conn, w.surface, on); return; }
		if (w.minimized === on) return;
		w.minimized = on;
		this.minAnim.set(w.key, { t0: performance.now(), on });
		if (on && this.focus === w) this.focusTop(w);
		if (!on) this.raise(w);
		this.redraw();
	}

	private wmResize(w: Win, width: number, height: number): void {
		if (w.conn >= 0) this.engine?.requestResize(w.conn, w.surface, width, height);
		else this.shellResize(w, width, height);
	}

	private wmTiled(w: Win, edges: number, width = 0, height = 0): void {
		if (w.conn >= 0) this.engine?.setTiled(w.conn, w.surface, edges, width, height);
		else if (edges) this.shellResize(w, width, height);
	}

	// ---- the desktop's own apps

	/** Adds an app the desktop draws (`make` builds it when first opened) to the menu and the taskbar. */
	addShellApp(app: App, icon: ImageBitmap, make: () => ShellApp): void {
		this.shellApps.set(app.id, { app, make });
		this.icons.set(app.icon, icon);
		this.redraw();
	}

	/** Opens a shell app's window, or brings it forward; returns its app. */
	openShell(id: string): ShellApp | null {
		const open = [...this.shellWins.values()].find((x) => x.win.appId === id);
		if (open) { this.setFocus(open.win); return open.app; }
		const spec = this.shellApps.get(id);
		if (!spec) return null;
		const app = spec.make();
		const layer = new Layer(this.r);
		const a = this.work();
		const width = Math.min(app.size.w, a.w - 40), height = Math.min(app.size.h, a.h - TITLE - 40);
		layer.size(width, height, this.dpr);
		let win: Win | null = null;
		app.invalidate = () => {
			layer.dirty = true;
			this.dirty = true;
			if (win && win.title !== app.title()) { win.title = app.title(); const l = this.titles.get(win.key); if (l) l.dirty = true; this.sync(); }
		};
		win = this.scene.adopt(++this.shellSeq, id, app.title(), width, height, layer.tex);
		win.minW = app.size.minW;
		win.minH = app.size.minH;
		this.shellWins.set(win.key, { app, win, layer });
		return app;
	}

	private shellResize(w: Win, width: number, height: number): void {
		const s = this.shellWins.get(w.key);
		if (!s) return;
		width = Math.round(Math.max(width, w.minW));
		height = Math.round(Math.max(height, w.minH));
		w.geo = { x: 0, y: 0, width, height };
		const surf = this.scene.surfs.get(`${w.conn}:${w.surface}`);
		if (surf) { surf.lw = width; surf.lh = height; }
		s.layer.size(width, height, this.dpr);
		const l = this.titles.get(w.key);
		if (l) l.dirty = true;
		this.redraw();
	}

	private shellClose(w: Win): void {
		const s = this.shellWins.get(w.key);
		if (!s) return;
		this.shellWins.delete(w.key);
		this.scene.release(w);
		s.app.closed?.();
		setTimeout(() => s.layer.destroy(), 400);
	}

	resize(): void {
		this.dpr = Math.min(devicePixelRatio || 1, 2);
		this.W = innerWidth;
		this.H = innerHeight;
		this.r.resize(Math.round(this.W * this.dpr), Math.round(this.H * this.dpr));
		this.paintWall();
		this.output();
		for (const w of this.z) if (w.maximized || this.tiled.get(w.key)) this.place(w);
		for (const sw of this.shellWins.values()) {
			if (sw.win.maximized) this.shellResize(sw.win, this.W, this.H - DOCK - TITLE);
			sw.layer.size(sw.win.geo.width, sw.win.geo.height, this.dpr);
		}
		this.dirty = true;
	}

	output(): void {
		const e = this.engine;
		if (!e) return;
		e.setScale(Math.max(1, Math.round(this.dpr)), Math.round(this.dpr * 120));
		e.setOutput(this.W, this.H);
		const tb = this.kiosk ? 0 : DOCK;
		e.setBounds(this.W, this.H - tb, this.W, this.H - tb - TITLE);
	}

	// ---- windows

	private mapped(w: Win): void {
		const a = this.work();
		const t = w.decorated ? TITLE : 0;
		const n = this.z.length % 8;
		w.x = Math.round(a.x + Math.max(0, (a.w - w.geo.width) / 2) + (n - 3) * 26);
		w.y = Math.round(a.y + t + Math.max(0, (a.h - t - w.geo.height) / 2) + (n - 3) * 26);
		w.x = Math.max(a.x, Math.min(w.x, a.x + a.w - Math.min(w.geo.width, a.w)));
		w.y = Math.max(a.y + t, Math.min(w.y, a.y + a.h - Math.min(w.geo.height, a.h - t)));
		if (w.geo.width > a.w || w.geo.height + t > a.h) this.wmResize(w, Math.min(w.geo.width, a.w - 40), Math.min(w.geo.height, a.h - t - 40));
		if (w.maximized) this.place(w);
		this.z.push(w);
		this.fade.set(w.key, performance.now());
		this.setFocus(w);
		const app = appFor(this.apps, w.appId);
		if (app && this.launching.delete(app.id)) this.updateCursor();
		this.sync();
		this.dirty = true;
		if (this.kiosk) {
			if (w.fullscreen) this.place(w);
			else this.engine?.setFullscreen(w.conn, w.surface, true);
		}
	}

	private unmapped(w: Win): void {
		const shown = this.z.includes(w) && !w.minimized;
		this.z = this.z.filter((x) => x !== w);
		const title = this.titles.get(w.key) ?? null;
		if (shown) {
			const ox = w.x - w.geo.x, oy = w.y - w.geo.y;
			const deco = w.decorated && !w.fullscreen;
			this.ghosts.push({
				t0: performance.now(), frame: this.frame(w), title: deco ? title : null,
				rad: w.maximized || w.fullscreen || this.tiled.get(w.key) ? 0 : RADIUS,
				parts: this.scene.stack(w).filter((p) => p.tex && p.lw).map((p) => ({ tex: p.tex!, x: ox + p.x, y: oy + p.y, w: p.lw, h: p.lh, swizzle: p.swizzle, root: p.surface === w.surface && deco })),
			});
			if (!deco) title?.destroy();
		} else title?.destroy();
		this.titles.delete(w.key);
		this.minAnim.delete(w.key);
		this.morphs.delete(w.key);
		this.shown.delete(w.key);
		this.saved.delete(w.key);
		this.tiled.delete(w.key);
		this.sentPos.delete(w.key);
		if (this.drag?.win === w) this.drag = null;
		if (this.grab?.surf.conn === w.conn && this.grab.surf.root === w.surface) this.grab = null;
		if (this.entered?.conn === w.conn && this.entered.root === w.surface) this.entered = null;
		if (this.focus === w) { this.focus = null; this.focusTop(); }
		this.sync();
		this.dirty = true;
		if (this.kiosk && !this.z.length) setTimeout(() => { if (!this.z.length) this.hooks.run("foot", false); }, 400);
	}

	/** Places a maximized, fullscreen or tiled window where its state says. */
	private place(w: Win): void {
		const a = this.work();
		const t = w.decorated ? TITLE : 0;
		if (w.fullscreen) { w.x = 0; w.y = 0; }
		else if (w.maximized) { w.x = a.x; w.y = a.y + t; }
		else {
			const edges = this.tiled.get(w.key) ?? 0;
			if (edges & EDGE_LEFT) { w.x = a.x; w.y = a.y + t; }
			else if (edges & EDGE_RIGHT) { w.x = a.x + Math.floor(a.w / 2); w.y = a.y + t; }
		}
		this.dirty = true;
	}

	private saveRect(w: Win): void {
		if (!this.saved.has(w.key)) this.saved.set(w.key, { x: w.x, y: w.y, w: w.geo.width, h: w.geo.height });
	}

	private restoreRect(w: Win): void {
		const s = this.saved.get(w.key);
		this.saved.delete(w.key);
		if (!s) return;
		w.x = s.x;
		w.y = s.y;
		this.wmResize(w, s.w, s.h);
	}

	private raise(w: Win): void {
		this.z = [...this.z.filter((x) => x !== w), w];
		this.dirty = true;
	}

	setFocus(w: Win | null): void {
		const e = this.engine;
		const prev = this.focus;
		if (prev === w) { if (w) this.raise(w); return; }
		for (const [code, conn] of this.keysSent) { e?.key(conn, now(), code, false); }
		this.keysSent.clear();
		this.alt.sent = false;
		if (prev && prev.conn >= 0 && (!w || prev.conn !== w.conn)) e?.keyboardLeave(prev.conn);
		this.focus = w;
		if (w) {
			if (w.minimized) this.wmMinimize(w, false);
			this.raise(w);
			if (w.conn >= 0) e?.keyboardEnter(w.conn, w.surface);
		}
		for (const l of this.titles.values()) l.dirty = true;
		this.sync();
		this.dirty = true;
	}

	private focusTop(except?: Win): void {
		const next = [...this.z].reverse().find((w) => w !== except && !w.minimized);
		this.setFocus(next ?? null);
	}

	private minimize(w: Win): void {
		this.wmMinimize(w, true);
	}

	private toggleMax(w: Win): void {
		this.wmMaximize(w, !w.maximized);
	}

	private close(w: Win): void {
		if (w.conn < 0) this.shellClose(w);
		else this.engine?.close(w.conn, w.surface);
	}

	private tile(w: Win, edges: number): void {
		if (w.maximized) this.wmMaximize(w, false);
		const a = this.work();
		this.morph(w);
		if (!edges) {
			this.tiled.delete(w.key);
			this.wmTiled(w, 0);
			this.restoreRect(w);
			return;
		}
		this.saveRect(w);
		this.tiled.set(w.key, edges);
		const t = w.decorated ? TITLE : 0;
		const half = Math.floor(a.w / 2);
		this.wmTiled(w, edges, edges & EDGE_RIGHT ? a.w - half : half, a.h - t);
		this.place(w);
	}

	private beginMove(w: Win, fromApp: boolean): void {
		if (fromApp && this.grab) { this.leave(this.grab.surf); this.grab = null; this.entered = null; }
		if (w.fullscreen) return;
		this.drag = { kind: "move", win: w, dx: this.ptr.x - w.x, dy: this.ptr.y - w.y, moved: false };
		this.setCursor("grabbing");
	}

	private beginResize(w: Win, edges: number): void {
		if (this.grab) { this.leave(this.grab.surf); this.grab = null; this.entered = null; }
		if (w.maximized || w.fullscreen || !edges) return;
		if (this.tiled.get(w.key)) { this.tiled.delete(w.key); this.saved.delete(w.key); this.wmTiled(w, 0); }
		this.drag = { kind: "resize", win: w, edges, sx: this.ptr.x, sy: this.ptr.y, w: w.geo.width, h: w.geo.height, right: w.x + w.geo.width, bottom: w.y + w.geo.height };
	}

	private dragTo(x: number, y: number): void {
		const d = this.drag!;
		const w = d.win;
		const a = this.work();
		if (d.kind === "move") {
			if (!d.moved && Math.hypot(x - (w.x + d.dx), y - (w.y + d.dy)) < 4) return;
			if (!d.moved) {
				d.moved = true;
				if (w.maximized || this.tiled.get(w.key)) {
					const s = this.saved.get(w.key);
					const ratio = (x - w.x) / Math.max(1, w.geo.width);
					if (w.maximized) this.wmMaximize(w, false);
					if (this.tiled.get(w.key)) { this.tiled.delete(w.key); this.wmTiled(w, 0); this.restoreRect(w); }
					this.saved.delete(w.key);
					const nw = s?.w ?? w.geo.width;
					d.dx = Math.round(ratio * nw);
				}
			}
			w.x = Math.round(x - d.dx);
			w.y = Math.round(Math.max(a.y + (w.decorated ? TITLE : 0), Math.min(y - d.dy, a.y + a.h - 24)));
			const half = Math.floor(a.w / 2);
			this.snap = y <= a.y + 2 ? { rect: { ...a }, edges: -1 }
				: x <= a.x + 2 ? { rect: { x: a.x, y: a.y, w: half, h: a.h }, edges: EDGE_LEFT | EDGE_TOP | EDGE_BOTTOM }
				: x >= a.x + a.w - 3 ? { rect: { x: a.x + half, y: a.y, w: a.w - half, h: a.h }, edges: EDGE_RIGHT | EDGE_TOP | EDGE_BOTTOM }
				: null;
		} else {
			let nw = d.w, nh = d.h;
			if (d.edges & EDGE_RIGHT) nw = d.w + (x - d.sx);
			if (d.edges & EDGE_LEFT) nw = d.w - (x - d.sx);
			if (d.edges & EDGE_BOTTOM) nh = d.h + (y - d.sy);
			if (d.edges & EDGE_TOP) nh = d.h - (y - d.sy);
			nw = Math.max(nw, w.minW || 160, 120);
			nh = Math.max(nh, w.minH || 80, 60);
			this.wmResize(w, Math.round(nw), Math.round(nh));
		}
		this.dirty = true;
	}

	private endDrag(): void {
		const d = this.drag;
		this.drag = null;
		if (d?.kind === "move" && this.snap) {
			if (this.snap.edges === -1) { this.saveRect(d.win); this.wmMaximize(d.win, true); }
			else this.tile(d.win, this.snap.edges);
		}
		this.snap = null;
		this.setCursor("default");
		this.dirty = true;
	}

	// ---- taskbar entries

	private entries(): Entry[] {
		const out: Entry[] = [];
		const byApp = new Map<string, Entry>();
		for (const id of this.pins) {
			const app = this.apps.find((a) => a.id === id);
			if (!app) continue;
			const e = { key: app.id, app, wins: [], title: app.name };
			byApp.set(app.id, e);
			out.push(e);
		}
		for (const w of [...this.scene.wins.values()].filter((w) => w.mapped).sort((a, b) => a.order - b.order)) {
			const app = appFor(this.apps, w.appId);
			const key = app?.id ?? `w:${w.appId || w.key}`;
			let e = byApp.get(key);
			if (!e) {
				e = { key, app, wins: [], title: app?.name ?? (w.title || w.appId || "Window") };
				byApp.set(key, e);
				out.push(e);
			}
			e.wins.push(w);
		}
		for (const { app } of this.launching.values()) {
			if (byApp.has(app.id)) continue;
			const e = { key: app.id, app, wins: [], title: app.name };
			byApp.set(app.id, e);
			out.push(e);
		}
		return out;
	}

	/** The icon a window's frame shows: VeilOS's own for the apps it knows (drawn once per palette), else the app's. */
	private iconFor(app: App | undefined): ImageBitmap | null {
		if (!app) return null;
		const own = this.icons.get(app.icon) ?? null;
		if (!hasVeilIcon(app) && own) return own;
		const b = this.veilBitmaps.get(app.id);
		if (b) return b;
		if (!this.veilPending.has(app.id)) {
			this.veilPending.add(app.id);
			void veilIconBitmap(app, C.dark, 64).then((x) => {
				this.veilPending.delete(app.id);
				this.veilBitmaps.set(app.id, x);
				for (const l of this.titles.values()) l.dirty = true;
				this.redraw();
			});
		}
		return own;
	}

	private activate(e: Entry): void {
		this.toggleMenu(false);
		if (!e.wins.length) { if (e.app && !this.launching.has(e.app.id)) this.start(e.app); return; }
		const top = [...this.z].reverse().find((w) => e.wins.includes(w));
		if (e.wins.length === 1 && top && this.focus === top && !top.minimized) { this.minimize(top); return; }
		if (this.focus && e.wins.includes(this.focus) && e.wins.length > 1) {
			const i = e.wins.indexOf(this.focus);
			this.setFocus(e.wins[(i + 1) % e.wins.length]!);
			return;
		}
		this.setFocus(top ?? e.wins[0]!);
	}

	start(app: App): void {
		closePopovers();
		if (this.shellApps.has(app.id)) { this.openShell(app.id); return; }
		const sheet = this.sheets.get(app);
		if (sheet) { shell.sheet = sheet; this.sync(); return; }
		const t0 = performance.now();
		this.launching.set(app.id, { app, t0 });
		setTimeout(() => { if (this.launching.get(app.id)?.t0 === t0) { this.launching.delete(app.id); this.updateCursor(); this.redraw(); } }, 30_000);
		this.updateCursor();
		this.redraw();
		this.hooks.launch(app);
	}

	private savePins(): void {
		localStorage.setItem(PINS_KEY, JSON.stringify(this.pins));
	}

	// ---- drawing

	render(t: number): void {
		const e = this.engine;
		if (this.drag?.kind === "resize") {
			const d = this.drag;
			if (d.edges & EDGE_LEFT) d.win.x = d.right - d.win.geo.width;
			if (d.edges & EDGE_TOP) d.win.y = d.bottom - d.win.geo.height;
		}
		for (const w of this.z) {
			const s = `${w.x},${w.y}`;
			if (e && w.conn >= 0 && this.sentPos.get(w.key) !== s) { this.sentPos.set(w.key, s); e.setWindowPosition(w.conn, w.surface, w.x, w.y); }
		}
		let animating = this.launching.size > 0;
		for (const [k, t0] of this.fade) { if (t - t0 > OPEN_MS) this.fade.delete(k); else animating = true; }
		for (const [k, a] of this.minAnim) { if (t - a.t0 > MIN_MS) this.minAnim.delete(k); else animating = true; }
		this.ghosts = this.ghosts.filter((g) => { if (t - g.t0 <= CLOSE_MS) return (animating = true); g.title?.destroy(); return false; });
		if (this.switcher && t - this.switchT0 < POP_MS) animating = true;
		for (const [k, m] of this.morphs) {
			const w = this.scene.wins.get(k);
			if (!w) { this.morphs.delete(k); continue; }
			// The app's new size has arrived (or is not coming): move.
			if (m.t0 === null && (Math.abs(w.geo.width - m.gw) > 1 || Math.abs(w.geo.height - m.gh) > 1 || t - m.req > 450)) m.t0 = t;
			if (m.t0 !== null && t - m.t0 > MORPH_MS) this.morphs.delete(k);
			else animating = true;
		}
		for (const sw of this.shellWins.values()) {
			if (sw.win.minimized && !this.minAnim.has(sw.win.key)) continue;
			if (sw.app.animating(t)) { sw.layer.dirty = true; animating = true; }
			if (sw.layer.dirty) { sw.layer.update((g) => sw.app.draw(g, sw.win.geo.width, sw.win.geo.height, t)); this.dirty = true; }
		}
		if (!this.dirty && !animating) return;
		this.dirty = false;
		const r = this.r;
		const d = this.dpr;
		r.begin(0.047, 0.051, 0.07);
		if (this.wall) r.image(this.wall, 0, 0, this.W * d, this.H * d);
		const full = [...this.z].reverse().find((w) => w.fullscreen && !w.minimized);
		const fade = (m: { t0: number | null } | undefined) => (m ? (m.t0 === null ? 0 : ease((t - m.t0) / MORPH_MS)) : 1);
		for (const w of this.z) {
			if ((w.minimized && !this.minAnim.get(w.key)?.on) || w === full) continue;
			const m = this.morphs.get(w.key);
			// Back from fullscreen: the black it was on fades as it shrinks.
			if (m?.unfull) r.fill(0, 0, this.W * d, this.H * d, 0, [0, 0, 0, 1 - fade(m)]);
			this.drawWindow(w, t);
		}
		for (const gh of this.ghosts) this.drawGhost(gh, t);
		if (this.snap) {
			const s = this.snap.rect;
			r.fill((s.x + 8) * d, (s.y + 8) * d, (s.w - 16) * d, (s.h - 16) * d, 16 * d, rgba(C.accent, 0.1), 1.5 * d, rgba(C.accent, 0.45));
		}
		const hidden = !!full && this.focus === full && !this.switcher;
		if (shell.hidden !== hidden) shell.hidden = hidden;
		if (full) {
			const m = this.morphs.get(full.key);
			const p = m?.full ? fade(m) : 1;
			r.fill(0, 0, this.W * d, this.H * d, 0, [0, 0, 0, p]);
			this.drawWindow(full, t);
		}
		if (this.switcher) this.drawSwitcher();
	}

	/**
	 * Where a window's animation puts it on screen: x → (tx + x·sx), y → (ty + y·sy), logical px, and how opaque.
	 * Opening grows it a little and fades it in; (un)minimizing shrinks it into its taskbar entry; maximize,
	 * fullscreen and tiling morph it from where it was to where it is, once the app has drawn its new size.
	 */
	private motion(w: Win, t: number): { tx: number; ty: number; sx: number; sy: number; a: number } {
		const f = this.frame(w);
		const mo = this.morphs.get(w.key);
		if (mo) {
			if (mo.t0 === null) return { tx: mo.from.x - w.x, ty: mo.from.y + (mo.from.h - mo.gh) - w.y, sx: 1, sy: 1, a: 1 };
			const p = ease((t - mo.t0) / MORPH_MS);
			const rx = mo.from.x + (f.x - mo.from.x) * p, ry = mo.from.y + (f.y - mo.from.y) * p;
			const sx = (mo.from.w + (f.w - mo.from.w) * p) / Math.max(1, f.w), sy = (mo.from.h + (f.h - mo.from.h) * p) / Math.max(1, f.h);
			return { tx: rx - f.x * sx, ty: ry - f.y * sy, sx, sy, a: 1 };
		}
		const about = (ox: number, oy: number, s: number, a: number) => ({ tx: ox * (1 - s), ty: oy * (1 - s), sx: s, sy: s, a });
		const m = this.minAnim.get(w.key);
		if (m) {
			const e = this.entries().find((x) => x.wins.includes(w));
			const h = e ? act.entryRect?.(e.key) : null;
			const p = ease((t - m.t0) / MIN_MS);
			const k = m.on ? p : 1 - p;
			return about(h ? h.x + h.width / 2 : this.W / 2, h ? h.y : this.H, 1 - 0.85 * k, 1 - k);
		}
		const t0 = this.fade.get(w.key);
		if (t0 !== undefined) {
			const p = ease((t - t0) / OPEN_MS);
			return about(f.x + f.w / 2, f.y + f.h / 2, 0.94 + 0.06 * p, p);
		}
		return { tx: 0, ty: 0, sx: 1, sy: 1, a: 1 };
	}


	private drawWindow(w: Win, t: number): void {
		const r = this.r;
		const mo = this.motion(w, t);
		const d0 = this.dpr;
		const X = (x: number) => (mo.tx + x * mo.sx) * d0;
		const Y = (y: number) => (mo.ty + y * mo.sy) * d0;
		const dW = d0 * mo.sx, dH = d0 * mo.sy, d = d0 * Math.min(mo.sx, mo.sy);
		const alpha = mo.a;
		const f = this.frame(w);
		this.shown.set(w.key, { f: { x: mo.tx + f.x * mo.sx, y: mo.ty + f.y * mo.sy, w: f.w * mo.sx, h: f.h * mo.sy }, gw: w.geo.width, gh: w.geo.height });
		const deco = w.decorated && !w.fullscreen;
		const square = w.maximized || w.fullscreen || !!this.tiled.get(w.key);
		const rad = square ? 0 : RADIUS;
		if (deco) {
			r.drawShadow(X(f.x), Y(f.y), f.w * dW, f.h * dH, rad * d, (this.focus === w ? 28 : 16) * d, (this.focus === w ? 0.5 : 0.32) * alpha, 8 * d);
			let l = this.titles.get(w.key);
			if (!l) { l = new Layer(r); this.titles.set(w.key, l); }
			l.size(f.w, TITLE, d0);
			l.update((g) => this.drawTitle(g, w, f.w, rad));
			r.image(l.tex, X(f.x), Y(f.y), f.w * dW, TITLE * dH, { alpha });
		} else if (!w.fullscreen && w.geo.x === 0 && w.geo.y === 0) {
			// An app that draws its own frame but no shadow (GTK 3 without a compositor's blessing): the desktop's.
			r.drawShadow(X(w.x), Y(w.y), w.geo.width * dW, w.geo.height * dH, (square ? 0 : 6) * d, (this.focus === w ? 24 : 14) * d, (this.focus === w ? 0.45 : 0.3) * alpha, 6 * d);
		}
		const ox = w.x - w.geo.x, oy = w.y - w.geo.y;
		for (const s of this.scene.stack(w)) {
			if (!s.tex || !s.lw) continue;
			const root = s.surface === w.surface;
			r.image(s.tex, X(ox + s.x), Y(oy + s.y), s.lw * dW, s.lh * dH, { alpha, swizzle: s.swizzle, radius: root && deco ? rad * d : 0, bottomOnly: root && deco });
		}
	}

	private drawGhost(gh: Ghost, t: number): void {
		const r = this.r;
		const p = ease((t - gh.t0) / CLOSE_MS);
		const s = 1 - 0.04 * p, a = 1 - p;
		const f = gh.frame, cx = f.x + f.w / 2, cy = f.y + f.h / 2, d0 = this.dpr, d = d0 * s;
		const X = (x: number) => (cx + (x - cx) * s) * d0;
		const Y = (y: number) => (cy + (y - cy) * s) * d0;
		if (gh.title) {
			r.drawShadow(X(f.x), Y(f.y), f.w * d, f.h * d, gh.rad * d, 16 * d, 0.32 * a, 8 * d);
			r.image(gh.title.tex, X(f.x), Y(f.y), f.w * d, TITLE * d, { alpha: a });
		}
		for (const q of gh.parts) r.image(q.tex, X(q.x), Y(q.y), q.w * d, q.h * d, { alpha: a, swizzle: q.swizzle, radius: q.root ? gh.rad * d : 0, bottomOnly: q.root });
	}

	private drawTitle(g: Ctx, w: Win, width: number, rad: number): void {
		const focused = this.focus === w;
		g.fillStyle = focused ? C.surface2 : C.surface;
		g.beginPath();
		g.roundRect(0, 0, width, TITLE, [rad, rad, 0, 0]);
		g.fill();
		g.fillStyle = C.line;
		g.fillRect(0, TITLE - 1, width, 1);
		const app = appFor(this.apps, w.appId);
		const icon = this.iconFor(app);
		let x = 13;
		if (icon) { g.drawImage(icon, x, (TITLE - 22) / 2, 22, 22); x += 30; }
		g.font = font(13, focused ? 600 : 500);
		g.fillStyle = focused ? C.text : C.muted;
		g.fillText(fit(g, w.title || app?.name || "", width - x - 3 * 36 - 16), x, TITLE / 2 + 0.5);
		const btns: [string, Glyph][] = [["min", "min"], ["max", w.maximized ? "restore" : "max"], ["close", "close"]];
		btns.forEach(([id, gl], i) => {
			const cx = width - 10 - (3 - i) * 36 + 18;
			const hovered = this.hover === `t:${w.key}:${id}`;
			if (hovered) {
				g.fillStyle = id === "close" ? C.danger : C.press;
				g.beginPath();
				g.arc(cx, TITLE / 2, 13, 0, Math.PI * 2);
				g.fill();
			}
			g.strokeStyle = hovered && id === "close" ? "#fff" : focused ? C.text : C.muted;
			glyph(g, gl, cx - 8, TITLE / 2 - 8, 16);
		});
	}









	private drawSwitcher(): void {
		const sw = this.switcher!;
		const r = this.r;
		const d = this.dpr;
		const n = sw.list.length;
		const cell = Math.min(200, (this.W - 80) / Math.max(1, n));
		const th = cell * 0.62;
		const W = cell * n + 24, H = th + 60;
		const x0 = (this.W - W) / 2, y0 = (this.H - H) / 2;
		const a = ease((performance.now() - this.switchT0) / POP_MS);
		r.drawShadow(x0 * d, y0 * d, W * d, H * d, 16 * d, 40 * d, 0.6 * a, 10 * d);
		r.fill(x0 * d, y0 * d, W * d, H * d, 16 * d, rgba(C.surface, 0.97 * a), 1 * d, rgba(C.dark ? "#ffffff" : "#000000", 0.1 * a));
		sw.list.forEach((w, i) => {
			const cx = x0 + 12 + i * cell;
			if (i === sw.i) r.fill((cx + 4) * d, (y0 + 10) * d, (cell - 8) * d, (H - 20) * d, 12 * d, rgba(C.accent, 0.12 * a), 1.5 * d, rgba(C.accent, 0.5 * a));
			const root = this.scene.surfs.get(`${w.conn}:${w.surface}`);
			if (root?.tex && root.lw) {
				const gx = w.geo.x, gy = w.geo.y, gw = w.geo.width || root.lw, gh = w.geo.height || root.lh;
				const s = Math.min((cell - 28) / gw, (th - 10) / gh);
				const dw = gw * s, dh = gh * s;
				const uv = [gx / root.lw, gy / root.lh, (gx + gw) / root.lw, (gy + gh) / root.lh];
				r.image(root.tex, (cx + (cell - dw) / 2) * d, (y0 + 18 + (th - 10 - dh) / 2) * d, dw * d, dh * d, { swizzle: root.swizzle, radius: 6 * d, uv, alpha: a });
			}
		});
		this.switchLayer.size(W, H, d);
		this.switchLayer.dirty = true;
		this.switchLayer.update((g) => {
			g.font = font(12.5, 500);
			g.textAlign = "center";
			sw.list.forEach((w, i) => {
				g.fillStyle = i === sw.i ? C.text : C.muted;
				g.fillText(fit(g, w.title || w.appId || "Window", cell - 20), 12 + i * cell + cell / 2, H - 22);
			});
		});
		r.image(this.switchLayer.tex, x0 * d, y0 * d, W * d, H * d, { alpha: a });
	}

	/** Draws the next frame even if nothing changed. */
	redraw(): void {
		this.sync();
		this.dirty = true;
	}

	// ---- shell actions

	/** Opens or closes the launcher. */
	toggleMenu(open = !shell.launcher): void {
		if (this.kiosk) return;
		closePopovers();
		shell.launcher = open;
		if (!open) this.canvas.focus();
	}

	private showDesktop(): void {
		const visible = this.z.filter((w) => !w.minimized);
		if (visible.length) for (const w of visible) this.minimize(w);
		else for (const w of this.z) this.wmMinimize(w, false);
	}

	private setPin(id: string, on: boolean): void {
		this.pins = on ? (this.pins.includes(id) ? this.pins : [...this.pins, id]) : this.pins.filter((p) => p !== id);
		shell.pins = this.pins;
		this.savePins();
		this.sync();
	}

	/** A dock entry's or a title bar's menu. */
	private entryMenu(e: Entry, x: number, y: number, above: boolean): void {
		const pinned = !!e.app && this.pins.includes(e.app.id);
		const items: MenuItem[] = [];
		if (e.wins.length > 1) {
			items.push({ heading: "Windows" });
			for (const w of e.wins) items.push({ label: w.title || e.title, icon: svg(L.AppWindow), checked: this.focus === w, action: () => this.setFocus(w) });
			items.push({ sep: true });
		}
		if (e.app) items.push({ label: e.wins.length ? "New window" : `Open ${e.app.name}`, icon: svg(L.Plus), action: () => this.start(e.app!) });
		if (e.app) items.push({ label: pinned ? "Unpin from dock" : "Keep in dock", icon: svg(pinned ? L.PinOff : L.Pin), action: () => this.setPin(e.app!.id, !pinned) });
		if (e.wins.length === 1) {
			const w = e.wins[0]!;
			items.push({ sep: true });
			items.push({ label: w.maximized ? "Restore" : "Maximize", icon: svg(w.maximized ? L.Minimize2 : L.Maximize2), action: () => this.toggleMax(w) });
			items.push({ label: w.minimized ? "Show" : "Minimize", icon: svg(L.Minus), action: () => (w.minimized ? this.setFocus(w) : this.minimize(w)) });
		}
		if (e.wins.length) items.push({ sep: true }, { label: e.wins.length > 1 ? "Close all windows" : "Close", icon: svg(L.X), danger: true, action: () => e.wins.forEach((w) => this.close(w)) });
		openMenu({ x, y, items, above });
	}

	private desktopMenu(ev: PointerEvent): void {
		const term = this.apps.find((a) => a.id === "foot");
		const files = this.apps.find((a) => a.id === "thunar");
		const settings = [...this.sheets.values()].includes("settings");
		openMenu({ x: ev.clientX, y: ev.clientY, items: [
			...(files ? [{ label: "Open Files", icon: svg(L.Folder), action: () => this.start(files) }] : []),
			...(term ? [{ label: "Open Terminal", icon: svg(L.SquareTerminal), hint: "Alt T", action: () => this.start(term) }] : []),
			{ sep: true },
			...(settings ? [{ label: "Change wallpaper", icon: svg(L.Image), action: () => this.openSettings("appearance") }, { label: "Settings", icon: svg(L.Settings), action: () => this.openSettings() }] : []),
			{ label: "Show desktop", icon: svg(L.Monitor), hint: "Alt D", action: () => this.showDesktop() },
		] });
	}

	/** Adds one of the shell's sheets as an app (in the launcher and the dock). */
	addSheet(app: App, sheet: Exclude<Sheet, null>): void {
		this.sheets.set(app, sheet);
		this.sync();
	}

	/** Opens Settings, at `page`. */
	openSettings(page = "home"): void {
		closePopovers();
		shell.settingsPage = page;
		shell.sheet = "settings";
		this.sync();
	}

	// ---- the shell's view of the desktop

	/** The shell's actions: what the dock, launcher and menus ask for. */
	private wire(): void {
		Object.assign(act, {
			start: (app: App) => this.start(app),
			activate: (key: string) => { const e = this.entries().find((x) => x.key === key); if (e) this.activate(e); },
			focusWin: (key: string) => { const w = this.scene.wins.get(key); if (w) this.setFocus(w); },
			closeWin: (key: string) => { const w = this.scene.wins.get(key); if (w) this.close(w); },
			pin: (id: string, on: boolean) => this.setPin(id, on),
			movePin: (id: string, to: number) => {
				const rest = this.pins.filter((p) => p !== id);
				rest.splice(Math.max(0, Math.min(to, rest.length)), 0, id);
				this.pins = rest;
				shell.pins = rest;
				this.savePins();
				this.sync();
			},
			showDesktop: () => this.showDesktop(),
			resetPins: () => { this.pins = [...DEFAULT_PINS]; shell.pins = this.pins; this.savePins(); this.sync(); },
			power: (what: "restart" | "shutdown") => this.hooks.power(what),
			host: (cmd: HostCmd) => this.hooks.host?.(cmd),
			refocus: () => this.canvas.focus(),
			search: (q: string) => search(this.apps, q),
			openStore: (q?: string) => { const app = this.shellApps.get("veil-store"); if (app) this.start(app.app); void q; },
			entryMenu: (key: string, x: number, y: number) => { const e = this.entries().find((v) => v.key === key); if (e) this.entryMenu(e, x, y, true); },
		});
		shell.host = !!this.hooks.host;
	}

	/** Brings the shell up to date (on the next microtask, once however many things changed). */
	sync(): void {
		if (this.syncQueued) return;
		this.syncQueued = true;
		queueMicrotask(() => {
			this.syncQueued = false;
			const dock: DockItem[] = this.entries().map((e) => ({
				key: e.key,
				name: e.wins.length === 1 ? e.wins[0]!.title || e.title : e.title,
				icon: this.iconUrl(e.app, e.key),
				app: e.app,
				wins: e.wins.map((w) => ({ key: w.key, title: w.title || e.title, minimized: w.minimized })),
				pinned: !!e.app && this.pins.includes(e.app.id),
				launching: !!e.app && this.launching.has(e.app.id),
				active: (!!this.focus && e.wins.includes(this.focus) && !this.focus.minimized) || (!!e.app && !!shell.sheet && this.sheets.get(e.app) === shell.sheet),
			}));
			shell.dock = dock;
			shell.apps = this.apps.map((app) => ({ app, icon: this.iconUrl(app, app.id) }));
			shell.kiosk = this.kiosk;
			shell.user = this.userName;
			shell.online = this.online;
			shell.hostFull = this.hostFull;
		});
	}

	/** The URL the shell shows `app`'s icon from: VeilOS's own for the apps it knows, else the app's, else the kind's. */
	private iconUrl(app: App | undefined, key: string): string {
		const own = app ? this.icons.get(app.icon) : null;
		if (!app || hasVeilIcon(app) || !own) return veilIconUrl(app ?? { id: key, name: "", generic: "", comment: "", exec: "", icon: "", terminal: /term|foot/i.test(key), categories: [], wmClass: "", keywords: "" }, C.dark);
		const u = this.iconUrls.get(app.icon);
		if (u) return u;
		void bitmapUrl(own).then((x) => { this.iconUrls.set(app.icon, x); this.sync(); });
		return veilIconUrl(app, C.dark);
	}

	/** Theme changed: VeilOS's icons are drawn again in the new palette. */
	themed(): void {
		this.veilBitmaps.clear();
		for (const l of this.titles.values()) l.dirty = true;
		this.paintWall();
		this.sync();
		this.redraw();
	}

	// ---- hit testing

	private windowAt(x: number, y: number): { w: Win; part: string; surf?: Surf; lx?: number; ly?: number; edges?: number } | null {
		const full = [...this.z].reverse().find((w) => w.fullscreen && !w.minimized);
		const order = full ? [full] : [...this.z].reverse();
		for (const w of order) {
			if (w.minimized) continue;
			const ox = w.x - w.geo.x, oy = w.y - w.geo.y;
			const stack = this.scene.stack(w);
			for (let i = stack.length - 1; i >= 0; i--) {
				const s = stack[i]!;
				if (!s.tex || !s.lw) continue;
				const lx = x - (ox + s.x), ly = y - (oy + s.y);
				if (lx < 0 || ly < 0 || lx >= s.lw || ly >= s.lh) continue;
				if (s.region && !inRegion(s.region, lx, ly)) continue;
				return { w, part: "surface", surf: s, lx, ly };
			}
			const f = this.frame(w);
			if (w.decorated && !w.fullscreen) {
				if (inside({ x: f.x, y: f.y, w: f.w, h: TITLE }, x, y)) {
					const bi = Math.floor((x - (f.x + f.w - 10 - 3 * 36)) / 36);
					if (bi >= 0 && bi < 3) return { w, part: ["min", "max", "close"][bi]! };
					return { w, part: "title" };
				}
				if (!w.maximized && !this.tiled.get(w.key) && inside({ x: f.x - GRIP, y: f.y - GRIP, w: f.w + 2 * GRIP, h: f.h + 2 * GRIP }, x, y)) {
					let edges = 0;
					if (x < f.x + 12) edges |= EDGE_LEFT;
					if (x >= f.x + f.w - 12) edges |= EDGE_RIGHT;
					if (y < f.y + 8) edges |= EDGE_TOP;
					if (y >= f.y + f.h - 12) edges |= EDGE_BOTTOM;
					if (edges) return { w, part: "edge", edges };
				}
			}
		}
		return null;
	}

	private edgeCursor(edges: number): string {
		const v = edges & (EDGE_TOP | EDGE_BOTTOM), h = edges & (EDGE_LEFT | EDGE_RIGHT);
		if (v && h) return (edges & EDGE_TOP) === (edges & EDGE_LEFT ? EDGE_TOP : 0) ? "nwse-resize" : "nesw-resize";
		return v ? "ns-resize" : "ew-resize";
	}

	private setCursor(c: string): void {
		if (c === this.cursor) return;
		this.cursor = c;
		this.updateCursor();
	}

	/** The system's busy cursor (an arrow with a spinner) while an app starts, where the pointer would be an arrow. */
	private updateCursor(): void {
		const plain = this.cursor === "default" || this.cursor === "auto" || this.cursor === "";
		this.canvas.style.cursor = this.launching.size && plain ? "progress" : this.cursor;
	}

	private setHover(id: string): void {
		if (id === this.hover) return;
		const prev = this.hover;
		this.hover = id;
		if (prev.startsWith("t:") || id.startsWith("t:")) for (const l of this.titles.values()) l.dirty = true;
		this.redraw();
	}

	private enter(s: Surf | null, lx: number, ly: number): void {
		const prev = this.entered;
		// A client's pointer focus is per connection; the desktop's own windows are each their own.
		if (prev && !(s && prev.conn === s.conn && (prev.conn >= 0 || prev.surface === s.surface))) this.leave(prev);
		if (s && s.conn >= 0 && (prev?.conn !== s.conn || prev.surface !== s.surface)) this.engine?.pointerEnter(s.conn, s.surface, lx, ly);
		this.entered = s;
		if (!s) this.setCursor("default");
	}

	private leave(s: Surf): void {
		if (s.conn >= 0) this.engine?.pointerLeave(s.conn);
		else this.shellWins.get(`${s.conn}:${s.root}`)?.app.pointer("leave", 0, 0, 0);
	}

	/** The pointer into a desktop-owned window, at screen x, y. */
	private shellPointer(s: Surf, kind: "move" | "down" | "up", x: number, y: number, button: number): void {
		const sw = this.shellWins.get(`${s.conn}:${s.root}`);
		if (sw) this.setCursor(sw.app.pointer(kind, x - sw.win.x, y - sw.win.y, button));
	}

	private dismissPopups(keep?: Surf): void {
		const e = this.engine;
		if (!e) return;
		for (const s of this.scene.surfs.values()) {
			if (s.role !== ROLE_POPUP || !s.tex) continue;
			if (keep && keep.conn === s.conn && keep.root === s.root) continue;
			e.popupDismiss(s.conn, s.surface);
		}
	}

	// ---- input

	private listen(): void {
		const c = this.canvas;
		c.addEventListener("contextmenu", (e) => e.preventDefault());
		c.addEventListener("pointermove", (e) => this.onMove(e));
		c.addEventListener("pointerdown", (e) => this.onDown(e));
		c.addEventListener("pointerup", (e) => this.onUp(e));
		c.addEventListener("pointercancel", (e) => this.onUp(e));
		c.addEventListener("pointerleave", () => { if (!this.grab && !this.drag) { this.enter(null, 0, 0); this.setHover(""); } });
		c.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
		c.addEventListener("keydown", (e) => this.onKey(e, true));
		c.addEventListener("keyup", (e) => this.onKey(e, false));
		c.addEventListener("blur", () => this.releaseKeys());
		addEventListener("resize", () => this.resize());
		document.addEventListener("visibilitychange", () => this.engine?.setSuspended(document.hidden));
	}



	private onMove(ev: PointerEvent): void {
		const x = ev.clientX, y = ev.clientY;
		const e = this.engine;
		this.ptr = { x, y };
		if (this.drag) { this.dragTo(x, y); return; }
		if (this.grab) {
			const s = this.grab.surf;
			if (s.conn < 0) { this.shellPointer(s, "move", x, y, 0); return; }
			const w = this.scene.win(s.conn, s.root);
			if (w && e) e.pointerMotion(s.conn, ev.timeStamp | 0, x - (w.x - w.geo.x + s.x), y - (w.y - w.geo.y + s.y), { dx: ev.movementX || 0, dy: ev.movementY || 0, time: ev.timeStamp * 1e3 });
			return;
		}
		const t = this.windowAt(x, y);
		if (t?.part === "surface") {
			this.setHover("");
			this.enter(t.surf!, t.lx!, t.ly!);
			if (t.surf!.conn < 0) { this.shellPointer(t.surf!, "move", x, y, 0); return; }
			e?.pointerMotion(t.surf!.conn, ev.timeStamp | 0, t.lx!, t.ly!, { dx: ev.movementX || 0, dy: ev.movementY || 0, time: ev.timeStamp * 1e3 });
			return;
		}
		this.enter(null, 0, 0);
		if (t && ["min", "max", "close"].includes(t.part)) this.setHover(`t:${t.w.key}:${t.part}`);
		else this.setHover("");
		this.setCursor(t?.part === "edge" ? this.edgeCursor(t.edges!) : "default");
	}

	private onDown(ev: PointerEvent): void {
		const x = ev.clientX, y = ev.clientY;
		this.canvas.focus();
		this.canvas.setPointerCapture(ev.pointerId);
		this.ptr = { x, y };
		if (this.alt.down) this.alt.used = true;
		if (this.grab) {
			const btn = BTN[ev.button];
			if (this.grab.surf.conn < 0) this.shellPointer(this.grab.surf, "down", x, y, ev.button);
			else if (btn !== undefined) this.engine?.pointerButton(this.grab.surf.conn, ev.timeStamp | 0, btn, true);
			this.grab.buttons |= 1 << ev.button;
			return;
		}
		const popped = !!(shell.launcher || shell.quick || shell.calendar || shell.menu);
		closePopovers();
		const t = this.windowAt(x, y);
		if (!t) {
			this.dismissPopups();
			if (ev.button === 2 && !this.kiosk) this.desktopMenu(ev);
			return;
		}
		void popped;
		const w = t.w;
		if (t.part !== "surface" || this.scene.surfs.get(`${t.surf!.conn}:${t.surf!.surface}`)?.role !== ROLE_POPUP) this.dismissPopups(t.surf);
		this.setFocus(w);
		if (ev.altKey && (ev.button === 0 || ev.button === 2)) {
			this.alt.used = true;
			if (ev.button === 0) this.beginMove(w, false);
			else {
				const f = this.frame(w);
				let edges = 0;
				edges |= x < f.x + f.w / 2 ? EDGE_LEFT : EDGE_RIGHT;
				edges |= y < f.y + f.h / 2 ? EDGE_TOP : EDGE_BOTTOM;
				this.beginResize(w, edges);
			}
			return;
		}
		switch (t.part) {
			case "surface": {
				const btn = BTN[ev.button];
				this.enter(t.surf!, t.lx!, t.ly!);
				if (t.surf!.conn < 0) this.shellPointer(t.surf!, "down", x, y, ev.button);
				else if (btn !== undefined) this.engine?.pointerButton(t.surf!.conn, ev.timeStamp | 0, btn, true);
				this.grab = { surf: t.surf!, buttons: 1 << ev.button };
				return;
			}
			case "title": {
				const tm = performance.now();
				if (ev.button === 0 && tm - this.lastClick.t < 400 && this.lastClick.key === w.key) { this.toggleMax(w); this.lastClick.t = 0; return; }
				this.lastClick = { t: tm, key: w.key };
				if (ev.button === 0) this.beginMove(w, false);
				else if (ev.button === 2) this.entryMenu({ key: w.key, wins: [w], title: w.title, app: appFor(this.apps, w.appId) }, ev.clientX, ev.clientY, false);
				return;
			}
			case "min": this.minimize(w); return;
			case "max": this.toggleMax(w); return;
			case "close": this.close(w); return;
			case "edge": this.beginResize(w, t.edges!); return;
		}
	}

	private onUp(ev: PointerEvent): void {
		if (this.drag) { this.endDrag(); return; }
		if (this.grab) {
			const btn = BTN[ev.button];
			if (this.grab.surf.conn < 0) { if (ev.type === "pointerup") this.shellPointer(this.grab.surf, "up", ev.clientX, ev.clientY, ev.button); }
			else if (btn !== undefined && ev.type === "pointerup") this.engine?.pointerButton(this.grab.surf.conn, ev.timeStamp | 0, btn, false);
			this.grab.buttons &= ~(1 << ev.button);
			if (!this.grab.buttons || ev.type === "pointercancel") {
				this.grab = null;
				this.onMove(ev);
			}
		}
	}

	private paintWall(): void {
		if (!this.W || !this.H) return;
		if (this.wall) this.r.destroy(this.wall);
		this.wall = this.r.createTexture();
		this.r.upload(this.wall, wallpaper(this.W, this.H, this.dpr, prefs.wallpaper), true);
		this.dirty = true;
	}

	private onWheel(ev: WheelEvent): void {
		ev.preventDefault();
		const x = ev.clientX, y = ev.clientY;
		const s = this.grab?.surf ?? this.entered;
		const e = this.engine;
		const unit = (ev.deltaMode === 1 ? 40 : ev.deltaMode === 2 ? 400 : 1) * prefs.scroll * (prefs.natural ? -1 : 1);
		if (s && s.conn < 0) {
			const sw = this.shellWins.get(`${s.conn}:${s.root}`);
			sw?.app.wheel(ev.deltaY * unit, x - sw.win.x, y - sw.win.y);
			return;
		}
		if (!s || !e) return;
		const step = (v: number) => Math.round((v * unit) / 100 * 120);
		if (ev.deltaY) e.pointerAxis(s.conn, ev.timeStamp | 0, 0, ev.deltaY * unit * 0.4, step(ev.deltaY));
		if (ev.deltaX) e.pointerAxis(s.conn, ev.timeStamp | 0, 1, ev.deltaX * unit * 0.4, step(ev.deltaX));
	}

	private releaseKeys(): void {
		for (const [code, conn] of this.keysSent) this.engine?.key(conn, now(), code, false);
		this.keysSent.clear();
		this.alt = { down: false, sent: false, used: false };
		if (this.switcher) this.finishSwitch();
	}

	private sendKey(ev: KeyboardEvent, code: number, pressed: boolean): void {
		const e = this.engine;
		const w = this.focus;
		if (!e) return;
		if (pressed) {
			if (!w || w.conn < 0) return;
			e.keyboardLocks(ev.getModifierState("CapsLock"), ev.getModifierState("NumLock"));
			e.key(w.conn, ev.timeStamp | 0, code, true);
			this.keysSent.set(code, w.conn);
		} else {
			const conn = this.keysSent.get(code);
			if (conn === undefined) return;
			e.key(conn, ev.timeStamp | 0, code, false);
			this.keysSent.delete(code);
		}
	}

	private startSwitch(back: boolean): void {
		const list = [...this.z].reverse();
		if (!list.length) return;
		if (!this.switcher) { this.switchT0 = performance.now(); this.switcher = { list, i: back ? list.length - 1 : Math.min(1, list.length - 1) }; }
		else this.switcher.i = (this.switcher.i + (back ? -1 : 1) + this.switcher.list.length) % this.switcher.list.length;
		this.dirty = true;
	}

	private finishSwitch(): void {
		const s = this.switcher;
		this.switcher = null;
		if (s) this.setFocus(s.list[s.i] ?? null);
		this.dirty = true;
	}

	/** Alt + key: the desktop's shortcuts. True when taken. */
	private shortcut(ev: KeyboardEvent): boolean {
		const w = this.focus;
		switch (ev.code) {
			case "Tab": case "Backquote": this.startSwitch(ev.shiftKey); return true;
			case "F4": if (w) this.close(w); return true;
			case "ArrowUp": if (w) { if (this.tiled.get(w.key)) this.tile(w, 0); if (!w.maximized) this.toggleMax(w); } return true;
			case "ArrowDown":
				if (w) { if (w.maximized) this.toggleMax(w); else if (this.tiled.get(w.key)) this.tile(w, 0); else this.minimize(w); }
				return true;
			case "ArrowLeft": if (w) this.tile(w, (this.tiled.get(w.key) ?? 0) & EDGE_RIGHT ? 0 : EDGE_LEFT | EDGE_TOP | EDGE_BOTTOM); return true;
			case "ArrowRight": if (w) this.tile(w, (this.tiled.get(w.key) ?? 0) & EDGE_LEFT ? 0 : EDGE_RIGHT | EDGE_TOP | EDGE_BOTTOM); return true;
			case "Space": this.toggleMenu(); return true;
			case "KeyD": this.showDesktop(); return true;
			case "KeyE": { const a = this.apps.find((x) => x.id === "thunar"); if (a) this.start(a); return true; }
			case "KeyT": case "Enter": { const a = this.apps.find((x) => x.id === "foot"); if (a) this.start(a); return true; }
		}
		return false;
	}



	private onKey(ev: KeyboardEvent, down: boolean): void {
		ev.preventDefault();
		const code = EVDEV[ev.code];
		const isAlt = ev.code === "AltLeft" || ev.code === "AltRight";
		if (isAlt) {
			if (down) {
				if (!ev.repeat) this.alt = { down: true, sent: false, used: false };
				return;
			}
			const tapped = this.alt.down && !this.alt.used && !this.alt.sent;
			if (this.alt.sent) this.sendKey(ev, EVDEV.AltLeft!, false);
			this.alt = { down: false, sent: false, used: false };
			if (this.switcher) { this.finishSwitch(); return; }
			if (tapped && prefs.altMenu) this.toggleMenu();
			return;
		}
		if (down && this.alt.down && ev.code === "Backquote" && this.hooks.host) {
			this.alt.used = true;
			if (!ev.repeat) this.hooks.host("shards");
			return;
		}
		if (down && this.alt.down) {
			this.alt.used = true;
			if (this.shortcut(ev)) return;
			if (!this.alt.sent && this.focus && !shell.launcher) {
				this.sendKey(ev, EVDEV.AltLeft!, true);
				this.alt.sent = true;
			}
		}
		if (down && (ev.ctrlKey && ev.altKey && ev.code === "KeyT")) { const a = this.apps.find((x) => x.id === "foot"); if (a) this.start(a); return; }
		if (down && ev.key === "Escape" && (shell.menu || shell.quick || shell.calendar)) { closePopovers(); return; }
		if (this.focus && this.focus.conn < 0) { if (down) this.shellWins.get(this.focus.key)?.app.key(ev); return; }
		if (code === undefined) return;
		this.sendKey(ev, code, down);
	}
}
