// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// The desktop's own preferences (Settings, Appearance and Mouse): kept in
// this browser with the machine's other page state, read by the desktop when
// it draws. The guest's settings (time zone, password, default apps) are the
// guest's, in its files.

export type Wallpaper = "glow" | "plain" | "dusk" | "grid";
/** "veil": as Veil has it (when Veil opened this), else dark. */
export type Theme = "veil" | "dark" | "light" | "system";

export interface Prefs {
	theme: Theme;
	/** An accent's id (shell/theme.ts), or "veil": Veil's. */
	accent: string;
	wallpaper: Wallpaper;
	/** 24-hour clock; null: the browser's locale decides. */
	clock24: boolean | null;
	/** The clock shows the date under the time. */
	clockDate: boolean;
	/** Scrolling moves the content the way the fingers do (as on a touchpad or phone). */
	natural: boolean;
	/** Wheel and touchpad speed, 0.5..2. */
	scroll: number;
	/** Tapping Alt alone opens the launcher. */
	altMenu: boolean;
	/** Notifications wait in quick settings instead of showing. */
	quiet: boolean;
	/** Windows open and close, and menus pop, without moving. */
	reduceMotion: boolean;
	/** Where the taskbar's apps sit. */
	taskbar: "center" | "left";
}

const KEY = "veil-desk-prefs";
const DEFAULTS: Prefs = { theme: "veil", accent: "veil", wallpaper: "glow", clock24: null, clockDate: true, natural: false, scroll: 1, altMenu: true, quiet: false, reduceMotion: false, taskbar: "center" };

function read(): Prefs {
	try {
		return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
	} catch {
		return { ...DEFAULTS };
	}
}

export const prefs: Prefs = $state(read());
const listeners = new Set<(k: keyof Prefs) => void>();

export function setPref<K extends keyof Prefs>(k: K, v: Prefs[K]): void {
	if (prefs[k] === v) return;
	prefs[k] = v;
	try { localStorage.setItem(KEY, JSON.stringify($state.snapshot(prefs))); } catch { /* private mode: this session only */ }
	for (const f of listeners) f(k);
}

export function onPref(f: (k: keyof Prefs) => void): void {
	listeners.add(f);
}
