// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// Veil's palettes (shroud src/lib/themes.js): dark and light, or the
// system's, with an optional accent. The shell's CSS reads the variables;
// the window frames the desktop draws read C (ui.ts), kept in step here.
import { C } from "../ui.ts";

export const MODES = {
	dark: { dark: true, c: { bg: "#0a0a0a", bg2: "#111111", surface: "#141414", surface2: "#1b1b1b", raised: "#232323", line: "rgba(255,255,255,0.08)", text: "#ededed", muted: "#9b9b9b", faint: "#5e5e5e", accent: "#ededed", onAccent: "#0a0a0a" } },
	light: { dark: false, c: { bg: "#f4f4f5", bg2: "#ececee", surface: "#ffffff", surface2: "#f4f4f5", raised: "#ffffff", line: "rgba(0,0,0,0.09)", text: "#111113", muted: "#6b6b72", faint: "#a1a1aa", accent: "#111113", onAccent: "#ffffff" } },
} as const;

export type Mode = "dark" | "light" | "system";

export const ACCENTS = [
	{ id: "mono", name: "Mono", hex: null },
	{ id: "blue", name: "Blue", hex: "#5b8cff" },
	{ id: "violet", name: "Violet", hex: "#9b87ff" },
	{ id: "teal", name: "Teal", hex: "#36bfc6" },
	{ id: "green", name: "Green", hex: "#45c07f" },
	{ id: "amber", name: "Amber", hex: "#eba23a" },
	{ id: "red", name: "Red", hex: "#ef6b6b" },
	{ id: "pink", name: "Pink", hex: "#ef79a8" },
] as const;

const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

export function isDark(mode: Mode): boolean {
	return mode === "light" ? false : mode === "system" ? !media || media.matches : true;
}

export function onSystemScheme(f: () => void): void {
	media?.addEventListener("change", f);
}

function rgb(hex: string): [number, number, number] {
	const h = hex.replace("#", "");
	const n = parseInt(h.length === 3 ? h.split("").map((x) => x + x).join("") : h, 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbaOf(hex: string, a: number): string {
	const [r, g, b] = rgb(hex);
	return `rgba(${r},${g},${b},${a})`;
}

function readableOn(hex: string): string {
	const [r, g, b] = rgb(hex).map((v) => {
		v /= 255;
		return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? "#0b0b10" : "#ffffff";
}

export function accentHex(id: string): string | null {
	if (id.startsWith("#")) return id;
	return ACCENTS.find((a) => a.id === id)?.hex ?? null;
}

/** Sets the page's variables (and C) for `mode` with accent `accent` (an id or #hex). */
export function applyTheme(mode: Mode, accent: string): void {
	const dark = isDark(mode);
	const c: Record<string, string> = { ...(dark ? MODES.dark : MODES.light).c };
	const hex = accentHex(accent);
	if (hex) {
		c.accent = hex;
		c.onAccent = readableOn(hex);
	}
	const s = document.documentElement.style;
	for (const [k, v] of Object.entries(c)) s.setProperty(`--${k}`, v);
	s.setProperty("--accent-soft", rgbaOf(c.accent!, dark ? 0.16 : 0.12));
	s.setProperty("--accent-ring", rgbaOf(c.accent!, 0.45));
	s.setProperty("--hover", dark ? "rgba(255,255,255,0.055)" : "rgba(0,0,0,0.045)");
	s.setProperty("--press", dark ? "rgba(255,255,255,0.09)" : "rgba(0,0,0,0.075)");
	s.setProperty("--glass", rgbaOf(c.surface!, dark ? 0.72 : 0.78));
	s.setProperty("--shadow", dark ? "0 18px 50px -12px rgba(0,0,0,0.6), 0 2px 8px rgba(0,0,0,0.3)" : "0 18px 50px -14px rgba(20,20,30,0.18), 0 2px 8px rgba(20,20,30,0.06)");
	document.documentElement.dataset.scheme = dark ? "dark" : "light";
	Object.assign(C, {
		bg: c.bg, surface: c.surface, surface2: c.surface2, raised: c.raised, line: c.line,
		line2: dark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.14)", text: c.text, muted: c.muted, faint: c.faint,
		hover: dark ? "rgba(255,255,255,0.055)" : "rgba(0,0,0,0.045)", press: dark ? "rgba(255,255,255,0.09)" : "rgba(0,0,0,0.075)",
		accent: c.accent, dark,
	});
}
