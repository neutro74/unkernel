// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// VeilOS's own apps' icons (the Store, Settings): a Lucide glyph on a
// rounded tile in Veil's palette. Every other app keeps its own icon; one
// without any gets its kind's glyph on the same tile. The same SVG is an
// <img> in the shell and a bitmap in the window frames the desktop draws.
import * as L from "lucide";
import type { App } from "../apps.ts";
import { categoryOf } from "../apps.ts";

type Node = L.IconNode;

/** By the app's desktop id (its .desktop file's name without the extension). */
const BY_ID: Record<string, Node> = {
	"veil-store": L.ShoppingBag,
	"veil-settings": L.Settings,
};

/** VeilOS's own apps' tiles: a colour each (top, bottom), the glyph white. */
const TINT: Record<string, [string, string]> = {
	"veil-store": ["#6b9bff", "#3d6be6"],
	"veil-settings": ["#8a8f9c", "#5b606c"],
};

/** By a .desktop category, before the kind's (the first that matches). */
const BY_TYPE: [string, Node][] = [
	["WebBrowser", L.Globe], ["FileManager", L.Folder], ["TerminalEmulator", L.SquareTerminal], ["TextEditor", L.FilePen],
	["Calculator", L.Calculator], ["Monitor", L.Activity], ["Archiving", L.Archive], ["Spreadsheet", L.Sheet],
	["WordProcessor", L.FileText], ["Player", L.CirclePlay], ["Viewer", L.Image], ["IDE", L.Code],
];

const BY_CATEGORY: Record<string, Node> = {
	Internet: L.Globe,
	Development: L.Code,
	Graphics: L.Palette,
	Multimedia: L.Music,
	Office: L.FileText,
	Games: L.Gamepad2,
	System: L.Cpu,
	Utilities: L.Wrench,
};

/** Whether `app` is one of VeilOS's own (its icon is always VeilOS's). */
export function hasVeilIcon(app: App | undefined): boolean {
	return !!app && app.id in BY_ID;
}

function glyphFor(app: App | undefined): Node {
	if (app && BY_ID[app.id]) return BY_ID[app.id]!;
	if (app?.terminal) return L.SquareTerminal;
	for (const [c, n] of BY_TYPE) if (app?.categories.includes(c)) return n;
	return BY_CATEGORY[app ? categoryOf(app) : ""] ?? L.AppWindow;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

function nodeSvg(n: Node): string {
	return n.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${esc(String(v))}"`).join(" ")}/>`).join("");
}

/** A Lucide glyph as SVG markup in a 24×24 box (stroke currentColor), for icons drawn in the shell. */
export function glyphSvg(n: Node, size = 24, stroke = 1.75): string {
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${nodeSvg(n)}</svg>`;
}

/** The tile: 64×64, rounded, a soft light from the top, the glyph centred; `tint` colours it (glyph white). */
export function tileSvg(n: Node, dark: boolean, tint?: [string, string]): string {
	const top = tint?.[0] ?? (dark ? "#2c2c2c" : "#ffffff"), bottom = tint?.[1] ?? (dark ? "#1a1a1a" : "#e9e9ec");
	const edge = tint ? "rgba(255,255,255,0.18)" : dark ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.10)";
	const ink = tint || dark ? "#f2f2f2" : "#18181b";
	return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>
<rect x="4" y="4" width="56" height="56" rx="15" fill="url(#g)"/>
<rect x="4.5" y="4.5" width="55" height="55" rx="14.5" fill="none" stroke="${edge}"/>
<g transform="translate(16 16) scale(1.3333)" fill="none" stroke="${ink}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${nodeSvg(n)}</g>
</svg>`;
}

const cache = new Map<string, string>();

/** VeilOS's icon for `app` as a data URL (an app of its own or a kind's glyph). */
export function veilIconUrl(app: App | undefined, dark: boolean): string {
	const key = `${app?.id ?? ""}|${dark}`;
	let u = cache.get(key);
	if (!u) {
		u = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(tileSvg(glyphFor(app), dark, app ? TINT[app.id] : undefined))}`;
		cache.set(key, u);
	}
	return u;
}

/** The same icon as a bitmap of `px` pixels, for the window frames. */
export async function veilIconBitmap(app: App | undefined, dark: boolean, px: number): Promise<ImageBitmap> {
	const img = new Image(px, px);
	img.src = veilIconUrl(app, dark);
	await img.decode();
	return createImageBitmap(img, { resizeWidth: px, resizeHeight: px });
}

/** An app's own icon (a bitmap the guest's theme gave) as an object URL, once per bitmap. */
const own = new WeakMap<ImageBitmap, string>();
export async function bitmapUrl(b: ImageBitmap): Promise<string> {
	let u = own.get(b);
	if (u) return u;
	const c = new OffscreenCanvas(b.width, b.height);
	c.getContext("2d")!.drawImage(b, 0, 0);
	u = URL.createObjectURL(await c.convertToBlob({ type: "image/png" }));
	own.set(b, u);
	return u;
}

