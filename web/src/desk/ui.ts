// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// What the shell draws with: Veil's colours and type, monochrome line
// glyphs, the wallpaper, and Layer, a 2D canvas the renderer shows as a
// texture (redrawn only when something on it changed).
import type { Renderer, Tex } from "./gl.ts";

export const C = {
	bg: "#0a0a0a",
	surface: "#141414",
	surface2: "#1b1b1b",
	raised: "#232323",
	line: "rgba(255,255,255,0.08)",
	line2: "rgba(255,255,255,0.14)",
	text: "#ededed",
	muted: "#9b9b9b",
	faint: "#5e5e5e",
	hover: "rgba(255,255,255,0.055)",
	press: "rgba(255,255,255,0.09)",
	danger: "#e5484d",
	accent: "#ededed",
	/** The palette is the dark one (shell/theme.ts applyTheme sets all of these). */
	dark: true,
};

/** The same colours for the renderer: straight RGBA 0..1. */
export const rgba = (hex: string, a = 1): number[] => {
	const n = parseInt(hex.slice(1), 16);
	return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, a];
};

export const font = (size: number, weight = 450) => `${weight} ${size}px "Geist Variable", ui-sans-serif, system-ui, sans-serif`;

export const GHOST = new Path2D("M16 3.5C21.25 3.5 25 7.9 25 13.4V22.5C25 24.6 25.4 26.4 26.2 28.2C24.4 29.3 22 28.6 20.8 26.6C19.6 28.4 18 29.2 16 29.2C14 29.2 12.4 28.4 11.2 26.6C10 28.6 7.6 29.3 5.8 28.2C6.6 26.4 7 24.6 7 22.5V13.4C7 7.9 10.75 3.5 16 3.5ZM10.8 14.4A1.7 2.3 0 1 0 14.2 14.4A1.7 2.3 0 1 0 10.8 14.4ZM17.8 14.4A1.7 2.3 0 1 0 21.2 14.4A1.7 2.3 0 1 0 17.8 14.4Z");

export type Glyph = "ghost" | "search" | "power" | "restart" | "network" | "offline" | "volume" | "close" | "max" | "restore" | "min" | "terminal" | "folder" | "globe" | "apps" | "chevron" | "desktop" | "settings" | "edit" | "shards";

/** A monochrome glyph in a `s`×`s` box at x, y, in the current strokeStyle/fillStyle. */
export function glyph(g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, name: Glyph, x: number, y: number, s: number): void {
	g.save();
	g.translate(x, y);
	g.scale(s / 24, s / 24);
	g.lineWidth = 1.75;
	g.lineCap = "round";
	g.lineJoin = "round";
	const p = new Path2D();
	switch (name) {
		case "ghost":
			g.scale(24 / 32, 24 / 32);
			g.fill(GHOST, "evenodd");
			g.restore();
			return;
		case "search": p.arc(10.5, 10.5, 6, 0, Math.PI * 2); p.moveTo(15, 15); p.lineTo(20, 20); break;
		case "power": p.arc(12, 13, 7, -Math.PI / 2 + 0.75, Math.PI * 1.5 - 0.75); p.moveTo(12, 3.5); p.lineTo(12, 11); break;
		case "restart": p.arc(12, 12, 7.5, -Math.PI / 2, Math.PI * 1.25); p.moveTo(12, 1.5); p.lineTo(14.5, 4.5); p.lineTo(11.5, 6.5); break;
		case "network": p.moveTo(3, 9.5); p.quadraticCurveTo(12, 1.5, 21, 9.5); p.moveTo(6, 13); p.quadraticCurveTo(12, 7.5, 18, 13); p.moveTo(9, 16.5); p.quadraticCurveTo(12, 14, 15, 16.5); p.moveTo(12, 19.8); p.lineTo(12, 20); break;
		case "offline": p.moveTo(3, 9.5); p.quadraticCurveTo(12, 1.5, 21, 9.5); p.moveTo(4, 4); p.lineTo(20, 20); p.moveTo(12, 19.8); p.lineTo(12, 20); break;
		case "volume": p.moveTo(4, 9.5); p.lineTo(7.5, 9.5); p.lineTo(12, 5.5); p.lineTo(12, 18.5); p.lineTo(7.5, 14.5); p.lineTo(4, 14.5); p.closePath(); p.moveTo(15.5, 9); p.quadraticCurveTo(17.5, 12, 15.5, 15); p.moveTo(18, 6.5); p.quadraticCurveTo(22, 12, 18, 17.5); break;
		case "close": p.moveTo(7, 7); p.lineTo(17, 17); p.moveTo(17, 7); p.lineTo(7, 17); break;
		case "max": p.roundRect(6.5, 6.5, 11, 11, 1.5); break;
		case "restore": p.roundRect(5.5, 8.5, 10, 10, 1.5); p.moveTo(8.5, 5.5); p.lineTo(17, 5.5); p.quadraticCurveTo(18.5, 5.5, 18.5, 7); p.lineTo(18.5, 15.5); break;
		case "min": p.moveTo(6.5, 12); p.lineTo(17.5, 12); break;
		case "terminal": p.roundRect(3, 4.5, 18, 15, 2.5); p.moveTo(7, 9.5); p.lineTo(10, 12); p.lineTo(7, 14.5); p.moveTo(12.5, 15); p.lineTo(16.5, 15); break;
		case "folder": p.moveTo(3, 7); p.quadraticCurveTo(3, 5, 5, 5); p.lineTo(9.5, 5); p.lineTo(11.5, 7.5); p.lineTo(19, 7.5); p.quadraticCurveTo(21, 7.5, 21, 9.5); p.lineTo(21, 17); p.quadraticCurveTo(21, 19, 19, 19); p.lineTo(5, 19); p.quadraticCurveTo(3, 19, 3, 17); p.closePath(); break;
		case "globe": p.arc(12, 12, 8.5, 0, Math.PI * 2); p.ellipse(12, 12, 3.8, 8.5, 0, 0, Math.PI * 2); p.moveTo(3.5, 12); p.lineTo(20.5, 12); break;
		case "shards": for (const [a, b] of [[5, 8], [12, 8], [19, 8], [5, 16], [12, 16], [19, 16]]) p.moveTo(a! + 2.1, b!), p.arc(a!, b!, 2.1, 0, Math.PI * 2); g.fill(p); g.restore(); return;
		case "apps": for (const [a, b] of [[5, 5], [13.5, 5], [5, 13.5], [13.5, 13.5]]) p.roundRect(a!, b!, 5.5, 5.5, 1.5); break;
		case "chevron": p.moveTo(9.5, 6.5); p.lineTo(15, 12); p.lineTo(9.5, 17.5); break;
		case "desktop": p.roundRect(3, 4.5, 18, 12, 2); p.moveTo(9, 20); p.lineTo(15, 20); p.moveTo(12, 16.5); p.lineTo(12, 20); break;
		case "settings": p.arc(12, 12, 3, 0, Math.PI * 2); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; p.moveTo(12 + Math.cos(a) * 6, 12 + Math.sin(a) * 6); p.lineTo(12 + Math.cos(a) * 8.5, 12 + Math.sin(a) * 8.5); } p.moveTo(18, 12); p.arc(12, 12, 6, 0, Math.PI * 2); break;
		case "edit": p.moveTo(5, 19); p.lineTo(5.5, 15.5); p.lineTo(15.5, 5.5); p.lineTo(18.5, 8.5); p.lineTo(8.5, 18.5); p.closePath(); break;
	}
	g.stroke(p);
	g.restore();
}

/** Text cut to `max` px with an ellipsis. */
export function fit(g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, s: string, max: number): string {
	if (g.measureText(s).width <= max) return s;
	let lo = 0, hi = s.length;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (g.measureText(s.slice(0, mid) + "…").width <= max) lo = mid;
		else hi = mid - 1;
	}
	return s.slice(0, lo).trimEnd() + "…";
}

type Ctx = OffscreenCanvasRenderingContext2D;

/** A 2D canvas shown as a texture. draw() gets a context in logical px. */
export class Layer {
	readonly canvas: OffscreenCanvas;
	readonly g: Ctx;
	tex: Tex;
	w = 0;
	h = 0;
	dpr = 1;
	dirty = true;

	private r: Renderer;

	constructor(r: Renderer) {
		this.r = r;
		this.canvas = new OffscreenCanvas(1, 1);
		this.g = this.canvas.getContext("2d")!;
		this.tex = r.createTexture();
	}

	size(w: number, h: number, dpr: number): void {
		if (w === this.w && h === this.h && dpr === this.dpr) return;
		this.w = w;
		this.h = h;
		this.dpr = dpr;
		this.canvas.width = Math.max(1, Math.round(w * dpr));
		this.canvas.height = Math.max(1, Math.round(h * dpr));
		this.dirty = true;
	}

	/** Redraws and uploads if dirty. */
	update(draw: (g: Ctx) => void): void {
		if (!this.dirty) return;
		this.dirty = false;
		const g = this.g;
		g.setTransform(1, 0, 0, 1, 0, 0);
		g.clearRect(0, 0, this.canvas.width, this.canvas.height);
		g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
		g.textBaseline = "middle";
		draw(g);
		this.r.upload(this.tex, this.canvas, true);
	}

	destroy(): void {
		this.r.destroy(this.tex);
	}
}

/** Veil's wallpapers, all near-black: "glow" (a soft light from the top left and the ghost, faint, at the lower
 * right), "plain", "dusk" (light rising from below) and "grid" (a fine grid of dots); each with fine grain. */
export function wallpaper(w: number, h: number, dpr: number, style: "glow" | "plain" | "dusk" | "grid" = "glow"): OffscreenCanvas {
	const c = new OffscreenCanvas(Math.round(w * dpr), Math.round(h * dpr));
	const g = c.getContext("2d")!;
	g.scale(dpr, dpr);
	g.fillStyle = C.bg;
	g.fillRect(0, 0, w, h);
	const glow = (x: number, y: number, r: number, a: number) => {
		const gr = g.createRadialGradient(x, y, 0, x, y, r);
		const tone = C.dark ? "255, 255, 255" : "0, 0, 0";
		gr.addColorStop(0, `rgba(${tone}, ${C.dark ? a : a * 0.5})`);
		gr.addColorStop(1, `rgba(${tone}, 0)`);
		g.fillStyle = gr;
		g.fillRect(0, 0, w, h);
	};
	const ghost = (a: number) => {
		const s = Math.min(w, h) * 0.42;
		g.save();
		g.translate(w - s * 0.92, h - s * 1.02);
		g.scale(s / 32, s / 32);
		g.fillStyle = C.dark ? `rgba(255, 255, 255, ${a})` : `rgba(0, 0, 0, ${a * 0.8})`;
		g.fill(GHOST, "evenodd");
		g.restore();
	};
	if (style === "glow") {
		glow(w * 0.12, h * 0.05, Math.max(w, h) * 0.75, 0.085);
		glow(w * 0.95, h * 1.05, Math.max(w, h) * 0.55, 0.05);
		ghost(0.035);
	} else if (style === "dusk") {
		const lin = g.createLinearGradient(0, 0, 0, h);
		lin.addColorStop(0, C.dark ? "#060606" : "#fafafa");
		lin.addColorStop(1, C.dark ? "#161616" : "#e4e4e7");
		g.fillStyle = lin;
		g.fillRect(0, 0, w, h);
		glow(w * 0.5, h * 1.15, Math.max(w, h) * 0.7, 0.11);
	} else if (style === "grid") {
		glow(w * 0.5, h * 0.4, Math.max(w, h) * 0.8, 0.05);
		const step = 28;
		g.fillStyle = C.dark ? "rgba(255, 255, 255, 0.07)" : "rgba(0, 0, 0, 0.09)";
		for (let y = step / 2; y < h; y += step) for (let x = step / 2; x < w; x += step) g.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
	}
	const img = g.getImageData(0, 0, c.width, c.height);
	const d = img.data;
	let seed = 7;
	for (let i = 0; i < d.length; i += 4) {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		const n = ((seed >> 16) & 7) - 3.5;
		d[i] = d[i]! + n; d[i + 1] = d[i + 1]! + n; d[i + 2] = d[i + 2]! + n;
	}
	g.putImageData(img, 0, 0);
	return c;
}
