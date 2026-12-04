// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// Puts the shell on the page over the desktop's canvas, in the theme
// Settings (or Veil) chose, and keeps the theme current.
import { mount } from "svelte";
import "./base.css";
import Shell from "./Shell.svelte";
import { hostTheme } from "./host.ts";
import { applyTheme, onSystemScheme, type Mode } from "./theme.ts";
import { onPref, prefs } from "../prefs.svelte.ts";

/** The look in force: Settings' choice, or Veil's where Settings says "as Veil" (dark and mono without Veil). */
function theme(): { mode: Mode; accent: string } {
	const mode = prefs.theme === "veil" ? hostTheme.mode ?? "dark" : prefs.theme;
	const accent = prefs.accent === "veil" ? hostTheme.accent ?? "mono" : prefs.accent;
	return { mode, accent };
}

/** Mounts the shell; `themed` runs after every change of theme (the desktop redraws its frames and wallpaper). */
export function mountShell(themed: () => void): void {
	const apply = () => {
		const t = theme();
		applyTheme(t.mode, t.accent);
		document.documentElement.dataset.motion = prefs.reduceMotion ? "none" : "";
		themed();
	};
	apply();
	onPref((k) => { if (k === "theme" || k === "accent" || k === "reduceMotion") apply(); });
	onSystemScheme(() => { if (theme().mode === "system") apply(); });
	const el = document.createElement("div");
	el.id = "shell";
	document.body.append(el);
	mount(Shell, { target: el });
}
