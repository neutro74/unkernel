// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// The shell's transitions, in Veil's curves: popovers grow from where they
// open, sheets rise, and nothing moves when motion is reduced.
import { prefs } from "../prefs.svelte.ts";

const glide = (t: number) => 1 - Math.pow(1 - t, 3.2);

/** A popover: fades in growing from `origin` (CSS transform-origin), and out a little faster. */
export function pop(_: Element, { origin = "bottom", y = 8, duration = 200 }: { origin?: string; y?: number; duration?: number } = {}) {
	if (prefs.reduceMotion) return { duration: 0 };
	return {
		duration,
		easing: glide,
		css: (t: number) => `opacity:${Math.min(1, t * 1.6)};transform-origin:${origin};transform:translateY(${(1 - t) * y}px) scale(${0.96 + 0.04 * t})`,
	};
}

/** A sheet: rises and grows into place. */
export function rise(_: Element, { duration = 320 }: { duration?: number } = {}) {
	if (prefs.reduceMotion) return { duration: 0 };
	return {
		duration,
		easing: glide,
		css: (t: number) => `opacity:${t};transform:translateY(${(1 - t) * 24}px) scale(${0.97 + 0.03 * t})`,
	};
}

export function fade(_: Element, { duration = 200 }: { duration?: number } = {}) {
	if (prefs.reduceMotion) return { duration: 0 };
	return { duration, css: (t: number) => `opacity:${t}` };
}

/** Focuses the element once it is on screen. */
export function autofocus(node: HTMLElement) {
	requestAnimationFrame(() => node.focus({ preventScroll: true }));
}
