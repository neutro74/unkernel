// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// Veil's desktop: a window manager and shell drawn into one canvas. The
// guest's apps are textures (scene.ts); the taskbar, start menu, window
// frames and menus are the shell's own canvases (ui.ts Layer). Nothing
// here is DOM but the canvas, so nothing on screen can be selected.
//
// Layout: a taskbar along the bottom (start button, pinned and running
// apps, tray, clock), a start menu above its left end (search,
// categories, apps), title bars for apps that let the desktop draw them,
// and snapping to the screen's edges. Alt is the desktop's key: tapped
// alone it opens the start menu; with Tab it switches windows, with the
// arrows it snaps, maximizes and minimizes, with F4 it closes, and Alt+drag
// moves a window from anywhere in it (Alt+right-drag resizes).
import { EDGE_BOTTOM, EDGE_LEFT, EDGE_RIGHT, EDGE_TOP, ROLE_POPUP, inRegion, type Engine } from "wland/engine";
import { appFor, categoryOf, CATEGORIES, search, type App } from "./apps.ts";
import type { Renderer, Tex } from "./gl.ts";
import { EVDEV } from "./keys.ts";
import { Scene, type Surf, type Win } from "./scene.ts";
import { C, fit, font, glyph, Layer, rgba, wallpaper, type Glyph } from "./ui.ts";

const TB = 52;
const TITLE = 38;
const RADIUS = 10;
const GRIP = 6;
const MENU_W = 640;
const BTN: Record<number, number> = { 0: 0x110, 1: 0x112, 2: 0x111, 3: 0x113, 4: 0x114 };
const PINS_KEY = "veil-desk-pins";
const DEFAULT_PINS = ["foot", "thunar", "chromium", "org.xfce.mousepad"];

type Ctx = OffscreenCanvasRenderingContext2D;
type Rect = { x: number; y: number; w: number; h: number };
type Hit = Rect & { id: string; act?: (e: PointerEvent) => void; tip?: string; cursor?: string };
type Drag =
	| { kind: "move"; win: Win; dx: number; dy: number; moved: boolean }
	| { kind: "resize"; win: Win; edges: number; sx: number; sy: number; w: number; h: number; right: number; bottom: number };
type Entry = { key: string; app?: App; wins: Win[]; title: string };
type MenuItem = { label: string; act: () => void; danger?: boolean } | null;

export interface DesktopHooks {
	launch(app: App): void;
	run(cmd: string, terminal?: boolean): void;
	power(what: "restart" | "shutdown"): void;
	log(line: string): void;
}

const inside = (r: Rect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
const now = () => Math.floor(performance.now());

export class Desktop {
	readonly scene: Scene;
	engine: Engine | null = null;
	apps: App[] = [];
	icons = new Map<string, ImageBitmap | null>();
	online = true;

	private W = 0;
	private H = 0;
	private dpr = 1;
	private dirty = true;
	private z: Win[] = [];
	private focus: Win | null = null;
	private wall: Tex | null = null;
	private overlay: Layer;
	private switchLayer: Layer;
	private titles = new Map<string, Layer>();
	private hits: Hit[] = [];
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
	private menu = { open: false, query: "", cat: "Favorites", sel: 0, scroll: 0 };
	private ctx: { x: number; y: number; items: MenuItem[] } | null = null;
	private switcher: { list: Win[]; i: number } | null = null;
	private toast: { text: string; until: number } | null = null;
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
		this.overlay = new Layer(r);
		this.switchLayer = new Layer(r);
		this.pins = JSON.parse(localStorage.getItem(PINS_KEY) ?? "null") ?? DEFAULT_PINS;
		this.scene = new Scene(r, {
			map: (w) => this.mapped(w),
			unmap: (w) => this.unmapped(w),
			changed: (w) => { if (w) this.titles.get(w.key) && (this.titles.get(w.key)!.dirty = true); this.overlay.dirty = true; this.dirty = true; },
			move: (w) => this.beginMove(w, true),
			resize: (w, edges) => this.beginResize(w, edges),
			maximize: (w, on) => { if (on) this.saveRect(w); else this.restoreRect(w); this.place(w); },
			fullscreen: () => { this.dirty = true; this.overlay.dirty = true; },
			minimize: (w, on) => { if (on && this.focus === w) this.focusTop(w); if (!on) this.raise(w); this.dirty = true; this.overlay.dirty = true; },
			cursor: (c) => this.setCursor(c),
		});
		this.listen();
		setInterval(() => { this.overlay.dirty = true; this.dirty = true; }, 15_000);
	}

	// ---- geometry

	private work(): Rect {
		return { x: 0, y: 0, w: this.W, h: this.H - TB };
	}

	private frame(w: Win): Rect {
		const t = w.decorated && !w.fullscreen ? TITLE : 0;
		return { x: w.x, y: w.y - t, w: w.geo.width, h: w.geo.height + t };
	}

	resize(): void {
		this.dpr = Math.min(devicePixelRatio || 1, 2);
		this.W = innerWidth;
		this.H = innerHeight;
		this.r.resize(Math.round(this.W * this.dpr), Math.round(this.H * this.dpr));
		this.overlay.size(this.W, this.H, this.dpr);
		if (this.wall) this.r.destroy(this.wall);
		this.wall = this.r.createTexture();
		this.r.upload(this.wall, wallpaper(this.W, this.H, this.dpr), true);
		this.output();
		for (const w of this.z) if (w.maximized || this.tiled.get(w.key)) this.place(w);
		this.dirty = true;
	}

	output(): void {
		const e = this.engine;
		if (!e) return;
		e.setScale(Math.max(1, Math.round(this.dpr)), Math.round(this.dpr * 120));
		e.setOutput(this.W, this.H);
		e.setBounds(this.W, this.H - TB, this.W, this.H - TB - TITLE);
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
		if (w.geo.width > a.w || w.geo.height + t > a.h) this.engine?.requestResize(w.conn, w.surface, Math.min(w.geo.width, a.w - 40), Math.min(w.geo.height, a.h - t - 40));
		if (w.maximized) this.place(w);
		this.z.push(w);
		this.fade.set(w.key, performance.now());
		this.setFocus(w);
		this.toast = null;
		this.overlay.dirty = true;
		this.dirty = true;
	}

	private unmapped(w: Win): void {
		this.z = this.z.filter((x) => x !== w);
		this.titles.get(w.key)?.destroy();
		this.titles.delete(w.key);
		this.saved.delete(w.key);
		this.tiled.delete(w.key);
		this.sentPos.delete(w.key);
		if (this.drag?.win === w) this.drag = null;
		if (this.grab?.surf.conn === w.conn && this.grab.surf.root === w.surface) this.grab = null;
		if (this.entered?.conn === w.conn && this.entered.root === w.surface) this.entered = null;
		if (this.focus === w) { this.focus = null; this.focusTop(); }
		this.overlay.dirty = true;
		this.dirty = true;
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
		this.engine?.requestResize(w.conn, w.surface, s.w, s.h);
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
		if (prev && (!w || prev.conn !== w.conn)) e?.keyboardLeave(prev.conn);
		this.focus = w;
		if (w) {
			if (w.minimized) e?.setMinimized(w.conn, w.surface, false);
			this.raise(w);
			e?.keyboardEnter(w.conn, w.surface);
		}
		for (const l of this.titles.values()) l.dirty = true;
		this.overlay.dirty = true;
		this.dirty = true;
	}

	private focusTop(except?: Win): void {
		const next = [...this.z].reverse().find((w) => w !== except && !w.minimized);
		this.setFocus(next ?? null);
	}

	private minimize(w: Win): void {
		this.engine?.setMinimized(w.conn, w.surface, true);
	}

	private toggleMax(w: Win): void {
		this.engine?.setMaximized(w.conn, w.surface, !w.maximized);
	}

	private close(w: Win): void {
		this.engine?.close(w.conn, w.surface);
	}

	private tile(w: Win, edges: number): void {
		const e = this.engine;
		if (!e) return;
		if (w.maximized) e.setMaximized(w.conn, w.surface, false);
		const a = this.work();
		if (!edges) {
			this.tiled.delete(w.key);
			e.setTiled(w.conn, w.surface, 0);
			this.restoreRect(w);
			return;
		}
		this.saveRect(w);
		this.tiled.set(w.key, edges);
		const t = w.decorated ? TITLE : 0;
		const half = Math.floor(a.w / 2);
		e.setTiled(w.conn, w.surface, edges, edges & EDGE_RIGHT ? a.w - half : half, a.h - t);
		this.place(w);
	}

	private beginMove(w: Win, fromApp: boolean): void {
		if (fromApp && this.grab) { this.engine?.pointerLeave(this.grab.surf.conn); this.grab = null; this.entered = null; }
		if (w.fullscreen) return;
		this.drag = { kind: "move", win: w, dx: this.ptr.x - w.x, dy: this.ptr.y - w.y, moved: false };
		this.setCursor("grabbing");
	}

	private beginResize(w: Win, edges: number): void {
		if (this.grab) { this.engine?.pointerLeave(this.grab.surf.conn); this.grab = null; this.entered = null; }
		if (w.maximized || w.fullscreen || !edges) return;
		if (this.tiled.get(w.key)) { this.tiled.delete(w.key); this.saved.delete(w.key); this.engine?.setTiled(w.conn, w.surface, 0); }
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
					if (w.maximized) this.engine?.setMaximized(w.conn, w.surface, false);
					if (this.tiled.get(w.key)) { this.tiled.delete(w.key); this.engine?.setTiled(w.conn, w.surface, 0); this.restoreRect(w); }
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
			this.engine?.requestResize(w.conn, w.surface, Math.round(nw), Math.round(nh));
		}
		this.dirty = true;
	}

	private endDrag(): void {
		const d = this.drag;
		this.drag = null;
		if (d?.kind === "move" && this.snap) {
			if (this.snap.edges === -1) { this.saveRect(d.win); this.engine?.setMaximized(d.win.conn, d.win.surface, true); }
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
		return out;
	}

	private iconFor(app: App | undefined): ImageBitmap | null {
		return app ? this.icons.get(app.icon) ?? null : null;
	}

	private activate(e: Entry): void {
		this.menu.open = false;
		if (!e.wins.length) { if (e.app) this.start(e.app); return; }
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
		this.menu.open = false;
		this.toast = { text: `Starting ${app.name}…`, until: performance.now() + 20_000 };
		this.overlay.dirty = true;
		this.dirty = true;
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
			if (e && this.sentPos.get(w.key) !== s) { this.sentPos.set(w.key, s); e.setWindowPosition(w.conn, w.surface, w.x, w.y); }
		}
		if (this.toast && t > this.toast.until) { this.toast = null; this.overlay.dirty = true; this.dirty = true; }
		let animating = false;
		for (const [k, t0] of this.fade) { if (t - t0 > 180) this.fade.delete(k); else animating = true; }
		if (!this.dirty && !animating && !this.overlay.dirty) return;
		this.dirty = false;
		const r = this.r;
		const d = this.dpr;
		r.begin(0.047, 0.051, 0.07);
		if (this.wall) r.image(this.wall, 0, 0, this.W * d, this.H * d);
		const full = [...this.z].reverse().find((w) => w.fullscreen && !w.minimized);
		for (const w of this.z) if (!w.minimized && w !== full) this.drawWindow(w, t);
		if (this.snap) {
			const s = this.snap.rect;
			r.fill((s.x + 8) * d, (s.y + 8) * d, (s.w - 16) * d, (s.h - 16) * d, 14 * d, rgba("#e9e9f1", 0.08), 1.5 * d, rgba("#e9e9f1", 0.35));
		}
		if (full) {
			r.fill(0, 0, this.W * d, this.H * d, 0, [0, 0, 0, 1]);
			this.drawWindow(full, t);
		}
		if (!full || this.focus !== full || this.menu.open || this.switcher) {
			this.overlay.update((g) => this.drawOverlay(g));
			r.image(this.overlay.tex, 0, 0, this.W * d, this.H * d);
		}
		if (this.switcher) this.drawSwitcher();
	}

	private drawWindow(w: Win, t: number): void {
		const r = this.r;
		const d = this.dpr;
		const t0 = this.fade.get(w.key);
		const alpha = t0 === undefined ? 1 : Math.min(1, (t - t0) / 180);
		const f = this.frame(w);
		const deco = w.decorated && !w.fullscreen;
		const square = w.maximized || w.fullscreen || !!this.tiled.get(w.key);
		const rad = square ? 0 : RADIUS;
		if (deco) {
			r.drawShadow(f.x * d, f.y * d, f.w * d, f.h * d, rad * d, (this.focus === w ? 28 : 16) * d, (this.focus === w ? 0.5 : 0.32) * alpha, 8 * d);
			let l = this.titles.get(w.key);
			if (!l) { l = new Layer(r); this.titles.set(w.key, l); }
			l.size(f.w, TITLE, d);
			l.update((g) => this.drawTitle(g, w, f.w, rad));
			r.image(l.tex, f.x * d, f.y * d, f.w * d, TITLE * d, { alpha });
		} else if (!w.fullscreen && w.geo.x === 0 && w.geo.y === 0) {
			// An app that draws its own frame but no shadow (GTK 3 without a compositor's blessing): the desktop's.
			r.drawShadow(w.x * d, w.y * d, w.geo.width * d, w.geo.height * d, (square ? 0 : 6) * d, (this.focus === w ? 24 : 14) * d, (this.focus === w ? 0.45 : 0.3) * alpha, 6 * d);
		}
		const ox = w.x - w.geo.x, oy = w.y - w.geo.y;
		for (const s of this.scene.stack(w)) {
			if (!s.tex || !s.lw) continue;
			const root = s.surface === w.surface;
			r.image(s.tex, (ox + s.x) * d, (oy + s.y) * d, s.lw * d, s.lh * d, { alpha, swizzle: s.swizzle, radius: root && deco ? rad * d : 0, bottomOnly: root && deco });
		}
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
		let x = 12;
		if (icon) { g.drawImage(icon, x, (TITLE - 18) / 2, 18, 18); x += 26; }
		g.font = font(13, focused ? 550 : 450);
		g.fillStyle = focused ? C.text : C.muted;
		g.fillText(fit(g, w.title || app?.name || "", width - x - 3 * 44 - 8), x, TITLE / 2 + 0.5);
		const btns: [string, Glyph][] = [["min", "min"], ["max", w.maximized ? "restore" : "max"], ["close", "close"]];
		btns.forEach(([id, gl], i) => {
			const bx = width - (3 - i) * 44;
			const hovered = this.hover === `t:${w.key}:${id}`;
			if (hovered) {
				g.fillStyle = id === "close" ? C.danger : C.hover;
				g.beginPath();
				g.roundRect(bx + 4, 5, 36, TITLE - 10, 7);
				g.fill();
			}
			g.strokeStyle = hovered && id === "close" ? "#fff" : focused ? C.text : C.muted;
			glyph(g, gl, bx + 12, (TITLE - 20) / 2, 20);
		});
	}

	private drawOverlay(g: Ctx): void {
		this.hits = [];
		this.drawTaskbar(g);
		if (this.menu.open) this.drawMenu(g);
		if (this.toast) this.drawToast(g);
		if (this.ctx) this.drawContext(g);
		const tip = this.hits.find((h) => h.id === this.hover)?.tip;
		if (tip && !this.ctx && !this.menu.open) this.drawTip(g, tip);
	}

	private button(g: Ctx, h: Hit, radius = 8): boolean {
		this.hits.push(h);
		const on = this.hover === h.id;
		if (on) {
			g.fillStyle = C.hover;
			g.beginPath();
			g.roundRect(h.x, h.y, h.w, h.h, radius);
			g.fill();
		}
		return on;
	}

	private drawTaskbar(g: Ctx): void {
		const y = this.H - TB;
		g.fillStyle = "rgba(12, 13, 18, 0.94)";
		g.fillRect(0, y, this.W, TB);
		g.fillStyle = C.line2;
		g.fillRect(0, y, this.W, 1);
		const cy = y + TB / 2;
		const S = 42;
		let x = 6;
		const startOn = this.button(g, { id: "start", x, y: cy - S / 2, w: S, h: S, act: () => this.toggleMenu(), tip: "Start (Alt)" });
		g.fillStyle = this.menu.open || startOn ? "#fff" : C.text;
		glyph(g, "ghost", x + 9, cy - 12, 24);
		x += S + 4;
		g.fillStyle = C.line2;
		g.fillRect(x + 2, cy - 12, 1, 24);
		x += 8;
		const right = this.W - 140;
		const list = this.entries();
		const each = Math.min(S + 4, Math.max(28, (right - x) / Math.max(1, list.length)));
		for (const e of list) {
			const active = !!this.focus && e.wins.includes(this.focus) && !this.focus.minimized;
			const title = e.wins.length === 1 ? e.wins[0]!.title || e.title : e.title;
			const hit: Hit = {
				id: `e:${e.key}`, x, y: cy - S / 2, w: each - 4, h: S, tip: title,
				act: (ev) => { if (ev.button === 2) this.entryMenu(e, ev); else this.activate(e); },
			};
			if (active) { g.fillStyle = C.press; g.beginPath(); g.roundRect(hit.x, hit.y, hit.w, hit.h, 8); g.fill(); }
			this.button(g, hit);
			const icon = this.iconFor(e.app);
			const is = 26;
			const ix = hit.x + (hit.w - is) / 2, iy = cy - is / 2 - 1;
			if (icon) g.drawImage(icon, ix, iy, is, is);
			else { g.strokeStyle = C.text; glyph(g, e.app?.terminal || /term|foot/i.test(e.key) ? "terminal" : "apps", ix + 1, iy + 1, 24); }
			if (e.wins.length) {
				g.fillStyle = active ? C.text : C.muted;
				const lw = active ? 16 : 5;
				g.beginPath();
				g.roundRect(hit.x + (hit.w - lw) / 2, y + TB - 5, lw, 3, 1.5);
				g.fill();
			}
			x += each;
		}
		// tray
		let tx = this.W - 10;
		const showDesktop: Hit = { id: "desk", x: this.W - 8, y, w: 8, h: TB, act: () => this.showDesktop(), tip: "Show desktop" };
		this.hits.push(showDesktop);
		if (this.hover === "desk") { g.fillStyle = C.hover; g.fillRect(showDesktop.x, y + 1, 8, TB - 1); }
		g.fillStyle = C.line2;
		g.fillRect(this.W - 9, cy - 12, 1, 24);
		const d = new Date();
		const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
		const date = d.toLocaleDateString([], { month: "short", day: "numeric" });
		g.font = font(12.5, 500);
		const cw = Math.max(g.measureText(time).width, 52) + 20;
		tx -= cw + 4;
		this.button(g, { id: "clock", x: tx, y: cy - S / 2, w: cw, h: S, tip: d.toLocaleDateString([], { weekday: "long", year: "numeric", month: "long", day: "numeric" }) });
		g.textAlign = "center";
		g.fillStyle = C.text;
		g.fillText(time, tx + cw / 2, cy - 7);
		g.font = font(11.5);
		g.fillStyle = C.muted;
		g.fillText(date, tx + cw / 2, cy + 9);
		g.textAlign = "left";
		tx -= 40;
		this.button(g, { id: "net", x: tx, y: cy - 18, w: 36, h: 36, tip: this.online ? "Connected to the internet" : "Offline" });
		g.strokeStyle = this.online ? C.text : C.faint;
		glyph(g, this.online ? "network" : "offline", tx + 8, cy - 10, 20);
	}

	private menuRect(): Rect {
		const h = Math.min(620, this.H - TB - 16);
		return { x: 8, y: this.H - TB - 8 - h, w: Math.min(MENU_W, this.W - 16), h };
	}

	private menuApps(): App[] {
		const m = this.menu;
		if (m.query) return search(this.apps, m.query);
		if (m.cat === "Favorites") {
			const fav = this.pins.map((id) => this.apps.find((a) => a.id === id)).filter((a): a is App => !!a);
			return fav.length ? fav : this.apps.slice(0, 8);
		}
		if (m.cat === "All apps") return this.apps;
		return this.apps.filter((a) => categoryOf(a) === m.cat);
	}

	private drawMenu(g: Ctx): void {
		const R = this.menuRect();
		const m = this.menu;
		this.hits.push({ id: "menu", ...R });
		g.save();
		g.shadowColor = "rgba(0, 0, 0, 0.55)";
		g.shadowBlur = 40;
		g.shadowOffsetY = 12;
		g.fillStyle = "rgba(21, 22, 30, 0.985)";
		g.beginPath();
		g.roundRect(R.x, R.y, R.w, R.h, 14);
		g.fill();
		g.restore();
		g.strokeStyle = C.line2;
		g.lineWidth = 1;
		g.beginPath();
		g.roundRect(R.x + 0.5, R.y + 0.5, R.w - 1, R.h - 1, 14);
		g.stroke();
		// search
		const sx = R.x + 16, sy = R.y + 16, sw = R.w - 32;
		g.fillStyle = C.bg;
		g.beginPath();
		g.roundRect(sx, sy, sw, 42, 10);
		g.fill();
		g.strokeStyle = C.line2;
		g.stroke();
		g.strokeStyle = C.muted;
		glyph(g, "search", sx + 12, sy + 11, 20);
		g.font = font(14.5);
		g.fillStyle = m.query ? C.text : C.faint;
		const shown = m.query || "Search apps";
		g.fillText(fit(g, shown, sw - 60), sx + 42, sy + 21.5);
		{
			const cx = sx + 42 + (m.query ? g.measureText(m.query).width + 1 : 0);
			g.fillStyle = C.text;
			g.fillRect(cx, sy + 12, 1.5, 19);
		}
		// categories
		const top = sy + 42 + 14;
		const foot = 58;
		const bodyH = R.y + R.h - foot - top;
		const catW = 176;
		const cats = ["Favorites", "All apps", ...CATEGORIES.map(([n]) => n).filter((n) => this.apps.some((a) => categoryOf(a) === n))];
		let cy = top;
		for (const c of cats) {
			const sel = !m.query && m.cat === c;
			const hit: Hit = { id: `cat:${c}`, x: R.x + 10, y: cy, w: catW - 10, h: 34, act: () => { m.cat = c; m.query = ""; m.sel = 0; m.scroll = 0; this.redraw(); } };
			if (sel) { g.fillStyle = C.press; g.beginPath(); g.roundRect(hit.x, hit.y, hit.w, hit.h, 8); g.fill(); }
			this.button(g, hit);
			g.font = font(13.5, sel ? 550 : 450);
			g.fillStyle = sel ? C.text : C.muted;
			g.fillText(c, hit.x + 12, cy + 17.5);
			cy += 36;
		}
		g.fillStyle = C.line;
		g.fillRect(R.x + catW + 6, top, 1, bodyH);
		// apps
		const lx = R.x + catW + 14, lw = R.x + R.w - 10 - lx;
		const apps = this.menuApps();
		const rowH = 50;
		const maxScroll = Math.max(0, apps.length * rowH - bodyH);
		m.scroll = Math.max(0, Math.min(m.scroll, maxScroll));
		m.sel = Math.max(0, Math.min(m.sel, apps.length - 1));
		this.hits.push({ id: "list", x: lx, y: top, w: lw, h: bodyH });
		g.save();
		g.beginPath();
		g.rect(lx, top, lw, bodyH);
		g.clip();
		if (!apps.length) {
			g.font = font(13.5);
			g.fillStyle = C.muted;
			g.fillText(m.query ? `Nothing installed matches "${m.query}"` : "No apps here yet", lx + 12, top + 24);
			if (m.query) {
				g.fillStyle = C.faint;
				g.font = font(12.5);
				g.fillText("Press Enter to search for it to install", lx + 12, top + 46);
			}
		}
		apps.forEach((a, i) => {
			const ry = top + i * rowH - m.scroll;
			if (ry + rowH < top || ry > top + bodyH) return;
			const hit: Hit = { id: `app:${a.id}`, x: lx, y: ry, w: lw, h: rowH - 2, act: (ev) => { if (ev.button === 2) this.appMenu(a, ev); else this.start(a); } };
			if (m.sel === i && (m.query || this.hover === "")) { g.fillStyle = C.press; g.beginPath(); g.roundRect(hit.x, hit.y, hit.w, hit.h, 9); g.fill(); }
			this.button(g, { ...hit, y: Math.max(ry, top), h: Math.min(ry + rowH - 2, top + bodyH) - Math.max(ry, top) }, 9);
			const icon = this.iconFor(a);
			if (icon) g.drawImage(icon, lx + 10, ry + 9, 30, 30);
			else { g.strokeStyle = C.muted; glyph(g, a.terminal ? "terminal" : "apps", lx + 13, ry + 12, 24); }
			g.font = font(13.5, 550);
			g.fillStyle = C.text;
			g.fillText(fit(g, a.name, lw - 70), lx + 52, ry + (a.generic || a.comment ? 17 : 24));
			if (a.generic || a.comment) {
				g.font = font(12);
				g.fillStyle = C.muted;
				g.fillText(fit(g, a.generic || a.comment, lw - 70), lx + 52, ry + 33);
			}
		});
		g.restore();
		if (maxScroll > 0) {
			const th = Math.max(30, bodyH * bodyH / (apps.length * rowH));
			g.fillStyle = C.line2;
			g.beginPath();
			g.roundRect(R.x + R.w - 6, top + (bodyH - th) * (m.scroll / maxScroll), 3, th, 1.5);
			g.fill();
		}
		// footer
		const fy = R.y + R.h - foot;
		g.fillStyle = C.line;
		g.fillRect(R.x, fy, R.w, 1);
		g.fillStyle = C.raised;
		g.beginPath();
		g.arc(R.x + 36, fy + foot / 2, 15, 0, Math.PI * 2);
		g.fill();
		g.fillStyle = C.text;
		glyph(g, "ghost", R.x + 27, fy + foot / 2 - 9, 18);
		g.font = font(13.5, 550);
		g.fillText("user", R.x + 60, fy + foot / 2);
		const pb: Hit = { id: "power", x: R.x + R.w - 52, y: fy + 9, w: 40, h: 40, tip: "Power", act: (ev) => this.powerMenu(ev) };
		this.button(g, pb);
		g.strokeStyle = C.text;
		glyph(g, "power", pb.x + 10, pb.y + 10, 20);
		const term = this.apps.find((a) => a.id === "foot");
		if (term) {
			const tb: Hit = { id: "m-term", x: pb.x - 44, y: pb.y, w: 40, h: 40, tip: "Terminal", act: () => this.start(term) };
			this.button(g, tb);
			glyph(g, "terminal", tb.x + 10, tb.y + 10, 20);
		}
	}

	private drawToast(g: Ctx): void {
		const t = this.toast!;
		g.font = font(13);
		const w = g.measureText(t.text).width + 36;
		const x = this.W - w - 12, y = this.H - TB - 12 - 40;
		g.fillStyle = "rgba(28, 29, 39, 0.97)";
		g.beginPath();
		g.roundRect(x, y, w, 40, 10);
		g.fill();
		g.strokeStyle = C.line2;
		g.stroke();
		g.fillStyle = C.text;
		g.fillText(t.text, x + 18, y + 20.5);
	}

	private drawTip(g: Ctx, text: string): void {
		const h = this.hits.find((x) => x.id === this.hover)!;
		g.font = font(12.5);
		const w = g.measureText(text).width + 20;
		const x = Math.max(6, Math.min(h.x + h.w / 2 - w / 2, this.W - w - 6));
		const y = h.y - 36;
		g.fillStyle = "rgba(28, 29, 39, 0.98)";
		g.beginPath();
		g.roundRect(x, y, w, 28, 7);
		g.fill();
		g.strokeStyle = C.line2;
		g.stroke();
		g.fillStyle = C.text;
		g.fillText(text, x + 10, y + 14.5);
	}

	private drawContext(g: Ctx): void {
		const c = this.ctx!;
		g.font = font(13.5);
		const w = Math.max(180, ...c.items.map((i) => (i ? g.measureText(i.label).width + 40 : 0)));
		const h = c.items.reduce((s, i) => s + (i ? 34 : 9), 0) + 10;
		const x = Math.max(6, Math.min(c.x, this.W - w - 6));
		const y = Math.max(6, Math.min(c.y, this.H - h - 6));
		this.hits.push({ id: "ctx", x, y, w, h });
		g.save();
		g.shadowColor = "rgba(0, 0, 0, 0.5)";
		g.shadowBlur = 24;
		g.shadowOffsetY = 6;
		g.fillStyle = "rgba(28, 29, 39, 0.99)";
		g.beginPath();
		g.roundRect(x, y, w, h, 10);
		g.fill();
		g.restore();
		g.strokeStyle = C.line2;
		g.stroke();
		let iy = y + 5;
		c.items.forEach((it, i) => {
			if (!it) { g.fillStyle = C.line2; g.fillRect(x + 10, iy + 4, w - 20, 1); iy += 9; return; }
			const hit: Hit = { id: `ctx:${i}`, x: x + 5, y: iy, w: w - 10, h: 32, act: () => { this.ctx = null; it.act(); this.redraw(); } };
			this.button(g, hit, 7);
			g.fillStyle = it.danger ? "#ff8b8f" : C.text;
			g.fillText(it.label, x + 18, iy + 16.5);
			iy += 34;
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
		r.drawShadow(x0 * d, y0 * d, W * d, H * d, 16 * d, 40 * d, 0.6, 10 * d);
		r.fill(x0 * d, y0 * d, W * d, H * d, 16 * d, rgba(C.surface, 0.97), 1 * d, rgba("#e1e4ff", 0.14));
		sw.list.forEach((w, i) => {
			const cx = x0 + 12 + i * cell;
			if (i === sw.i) r.fill((cx + 4) * d, (y0 + 10) * d, (cell - 8) * d, (H - 20) * d, 12 * d, rgba("#e9e9f1", 0.1), 1 * d, rgba("#e9e9f1", 0.25));
			const root = this.scene.surfs.get(`${w.conn}:${w.surface}`);
			if (root?.tex && root.lw) {
				const gx = w.geo.x, gy = w.geo.y, gw = w.geo.width || root.lw, gh = w.geo.height || root.lh;
				const s = Math.min((cell - 28) / gw, (th - 10) / gh);
				const dw = gw * s, dh = gh * s;
				const uv = [gx / root.lw, gy / root.lh, (gx + gw) / root.lw, (gy + gh) / root.lh];
				r.image(root.tex, (cx + (cell - dw) / 2) * d, (y0 + 18 + (th - 10 - dh) / 2) * d, dw * d, dh * d, { swizzle: root.swizzle, radius: 6 * d, uv });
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
		r.image(this.switchLayer.tex, x0 * d, y0 * d, W * d, H * d);
	}

	private redraw(): void {
		this.overlay.dirty = true;
		this.dirty = true;
	}

	// ---- shell actions

	toggleMenu(open = !this.menu.open): void {
		this.menu = { ...this.menu, open, query: "", sel: 0, scroll: 0, cat: "Favorites" };
		this.ctx = null;
		this.redraw();
	}

	private showDesktop(): void {
		const visible = this.z.filter((w) => !w.minimized);
		if (visible.length) for (const w of visible) this.minimize(w);
		else for (const w of this.z) this.engine?.setMinimized(w.conn, w.surface, false);
	}

	private entryMenu(e: Entry, ev: PointerEvent): void {
		const pinned = !!e.app && this.pins.includes(e.app.id);
		const items: MenuItem[] = [];
		if (e.app) items.push({ label: e.wins.length ? "New window" : `Open ${e.app.name}`, act: () => this.start(e.app!) });
		if (e.app) items.push({ label: pinned ? "Unpin from taskbar" : "Pin to taskbar", act: () => { this.pins = pinned ? this.pins.filter((p) => p !== e.app!.id) : [...this.pins, e.app!.id]; this.savePins(); } });
		if (e.wins.length) {
			items.push(null);
			if (e.wins.length === 1) {
				const w = e.wins[0]!;
				items.push({ label: w.maximized ? "Restore" : "Maximize", act: () => this.toggleMax(w) });
				items.push({ label: w.minimized ? "Show" : "Minimize", act: () => (w.minimized ? this.setFocus(w) : this.minimize(w)) });
			}
			items.push({ label: e.wins.length > 1 ? "Close all windows" : "Close window", act: () => e.wins.forEach((w) => this.close(w)), danger: true });
		}
		this.ctx = { x: ev.clientX, y: this.H - TB - 8 - (items.reduce((s, i) => s + (i ? 34 : 9), 0) + 10), items };
		this.redraw();
	}

	private appMenu(a: App, ev: PointerEvent): void {
		const pinned = this.pins.includes(a.id);
		this.ctx = { x: ev.clientX, y: ev.clientY, items: [
			{ label: `Open ${a.name}`, act: () => this.start(a) },
			{ label: pinned ? "Unpin from taskbar" : "Pin to taskbar", act: () => { this.pins = pinned ? this.pins.filter((p) => p !== a.id) : [...this.pins, a.id]; this.savePins(); } },
		] };
		this.redraw();
	}

	private powerMenu(ev: PointerEvent): void {
		this.ctx = { x: ev.clientX - 160, y: ev.clientY - 90, items: [
			{ label: "Restart", act: () => this.hooks.power("restart") },
			{ label: "Shut down", act: () => this.hooks.power("shutdown"), danger: true },
		] };
		this.redraw();
	}

	private desktopMenu(ev: PointerEvent): void {
		const term = this.apps.find((a) => a.id === "foot");
		const files = this.apps.find((a) => a.id === "thunar");
		this.ctx = { x: ev.clientX, y: ev.clientY, items: [
			...(term ? [{ label: "Open Terminal", act: () => this.start(term) }] : []),
			...(files ? [{ label: "Open Files", act: () => this.start(files) }] : []),
			null,
			{ label: "Show desktop", act: () => this.showDesktop() },
		] };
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
					const bi = Math.floor((x - (f.x + f.w - 3 * 44)) / 44);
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
		this.canvas.style.cursor = c;
	}

	private setHover(id: string): void {
		if (id === this.hover) return;
		const prev = this.hover;
		this.hover = id;
		if (prev.startsWith("t:") || id.startsWith("t:")) for (const l of this.titles.values()) l.dirty = true;
		this.redraw();
	}

	private enter(s: Surf | null, lx: number, ly: number): void {
		const e = this.engine;
		if (!e) return;
		if (this.entered && (!s || this.entered.conn !== s.conn)) e.pointerLeave(this.entered.conn);
		if (s && (this.entered?.conn !== s.conn || this.entered.surface !== s.surface)) e.pointerEnter(s.conn, s.surface, lx, ly);
		this.entered = s;
		if (!s) this.setCursor("default");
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

	private overlayAt(x: number, y: number): Hit | undefined {
		for (let i = this.hits.length - 1; i >= 0; i--) if (inside(this.hits[i]!, x, y)) return this.hits[i];
		return undefined;
	}

	private overlayShown(): boolean {
		const full = [...this.z].reverse().find((w) => w.fullscreen && !w.minimized);
		return !full || this.focus !== full || this.menu.open;
	}

	private onMove(ev: PointerEvent): void {
		const x = ev.clientX, y = ev.clientY;
		const e = this.engine;
		this.ptr = { x, y };
		if (this.drag) { this.dragTo(x, y); return; }
		if (this.grab) {
			const s = this.grab.surf;
			const w = this.scene.win(s.conn, s.root);
			if (w && e) e.pointerMotion(s.conn, ev.timeStamp | 0, x - (w.x - w.geo.x + s.x), y - (w.y - w.geo.y + s.y), { dx: ev.movementX || 0, dy: ev.movementY || 0, time: ev.timeStamp * 1e3 });
			return;
		}
		const h = this.overlayShown() ? this.overlayAt(x, y) : undefined;
		if (h && h.id !== "menu" && h.id !== "ctx") { this.enter(null, 0, 0); this.setHover(h.act || h.tip ? h.id : ""); this.setCursor("default"); return; }
		if (h) { this.enter(null, 0, 0); this.setHover(""); return; }
		const t = this.windowAt(x, y);
		if (t?.part === "surface") {
			this.setHover("");
			this.enter(t.surf!, t.lx!, t.ly!);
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
			if (btn !== undefined) this.engine?.pointerButton(this.grab.surf.conn, ev.timeStamp | 0, btn, true);
			this.grab.buttons |= 1 << ev.button;
			return;
		}
		const h = this.overlayShown() ? this.overlayAt(x, y) : undefined;
		if (this.ctx && h?.id !== "ctx" && !h?.id.startsWith("ctx:")) { this.ctx = null; this.redraw(); if (!h) return; }
		if (h) {
			if (this.menu.open && h.id !== "menu" && h.id !== "start" && !h.id.startsWith("cat:") && !h.id.startsWith("app:") && h.id !== "list" && h.id !== "power" && h.id !== "m-term" && !h.id.startsWith("ctx")) this.toggleMenu(false);
			h.act?.(ev);
			this.redraw();
			return;
		}
		if (this.menu.open) this.toggleMenu(false);
		const t = this.windowAt(x, y);
		if (!t) {
			this.dismissPopups();
			if (ev.button === 2) this.desktopMenu(ev);
			return;
		}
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
				if (btn !== undefined) this.engine?.pointerButton(t.surf!.conn, ev.timeStamp | 0, btn, true);
				this.grab = { surf: t.surf!, buttons: 1 << ev.button };
				return;
			}
			case "title": {
				const tm = performance.now();
				if (ev.button === 0 && tm - this.lastClick.t < 400 && this.lastClick.key === w.key) { this.toggleMax(w); this.lastClick.t = 0; return; }
				this.lastClick = { t: tm, key: w.key };
				if (ev.button === 0) this.beginMove(w, false);
				else if (ev.button === 2) this.entryMenu({ key: w.key, wins: [w], title: w.title, app: appFor(this.apps, w.appId) }, ev);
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
			if (btn !== undefined && ev.type === "pointerup") this.engine?.pointerButton(this.grab.surf.conn, ev.timeStamp | 0, btn, false);
			this.grab.buttons &= ~(1 << ev.button);
			if (!this.grab.buttons || ev.type === "pointercancel") {
				this.grab = null;
				this.onMove(ev);
			}
		}
	}

	private onWheel(ev: WheelEvent): void {
		ev.preventDefault();
		const x = ev.clientX, y = ev.clientY;
		const h = this.overlayShown() ? this.overlayAt(x, y) : undefined;
		if (h) {
			if (h.id === "list" || h.id.startsWith("app:")) { this.menu.scroll += ev.deltaY * (ev.deltaMode === 1 ? 40 : 1); this.redraw(); }
			return;
		}
		const s = this.grab?.surf ?? this.entered;
		const e = this.engine;
		if (!s || !e) return;
		const unit = ev.deltaMode === 1 ? 40 : ev.deltaMode === 2 ? 400 : 1;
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
			if (!w) return;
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
		if (!this.switcher) this.switcher = { list, i: back ? list.length - 1 : Math.min(1, list.length - 1) };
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

	private menuKey(ev: KeyboardEvent): void {
		const m = this.menu;
		const apps = this.menuApps();
		if (ev.key === "Escape") this.toggleMenu(false);
		else if (ev.key === "Enter") {
			const a = apps[m.sel];
			if (a) this.start(a);
			else if (m.query) { const q = m.query.replace(/'/g, `'\\''`); this.toggleMenu(false); this.hooks.run(`fish -C 'search ${q}'`, true); }
		} else if (ev.key === "ArrowDown") { m.sel = Math.min(apps.length - 1, m.sel + 1); this.scrollTo(); }
		else if (ev.key === "ArrowUp") { m.sel = Math.max(0, m.sel - 1); this.scrollTo(); }
		else if (ev.key === "Backspace") { m.query = ev.ctrlKey ? "" : m.query.slice(0, -1); m.sel = 0; m.scroll = 0; }
		else if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey) { m.query += ev.key; m.sel = 0; m.scroll = 0; this.hover = ""; }
		this.redraw();
	}

	private scrollTo(): void {
		const R = this.menuRect();
		const bodyH = R.h - 16 - 42 - 14 - 58;
		const y = this.menu.sel * 50;
		if (y < this.menu.scroll) this.menu.scroll = y;
		if (y + 50 > this.menu.scroll + bodyH) this.menu.scroll = y + 50 - bodyH;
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
			if (tapped) this.toggleMenu();
			return;
		}
		if (down && this.alt.down) {
			this.alt.used = true;
			if (this.shortcut(ev)) return;
			if (!this.alt.sent && this.focus && !this.menu.open) {
				this.sendKey(ev, EVDEV.AltLeft!, true);
				this.alt.sent = true;
			}
		}
		if (down && (ev.ctrlKey && ev.altKey && ev.code === "KeyT")) { const a = this.apps.find((x) => x.id === "foot"); if (a) this.start(a); return; }
		if (this.menu.open && down) { this.menuKey(ev); return; }
		if (this.ctx && down && ev.key === "Escape") { this.ctx = null; this.redraw(); return; }
		if (code === undefined) return;
		this.sendKey(ev, code, down);
	}
}
