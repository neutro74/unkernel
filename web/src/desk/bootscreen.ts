// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// The boot screen: the ghost, the stage and a progress bar over Linux's console as it boots, on a 2D canvas of
// its own over the desktop's until the desktop is ready, then faded out. The bar's middle part (the kernel
// started, the desktop not yet) goes by time, against how long the last boot here took (BOOT_KEY).
import type { BootProgress } from "../sdk.ts";
import { C, GHOST, font, wallpaper } from "./ui.ts";
import { shell } from "./shell/state.svelte.ts";

const BOOT_KEY = "veil-boot-ms";
const MONO = (s: number) => `400 ${s}px "Geist Mono Variable", ui-monospace, monospace`;
const LINES = 400;
const FADE_MS = 450;

export class BootScreen {
	private canvas = document.createElement("canvas");
	private g = this.canvas.getContext("2d")!;
	private bg: OffscreenCanvas | null = null;
	private lines: string[] = [];
	private partial = "";
	private init = false;
	private dec = new TextDecoder();
	private stage = "Starting VeilOS";
	private detail = "";
	private failed = false;
	private shown = 0;
	private target = 0.02;
	private t0 = performance.now();
	private started = 0;
	private expect = Number(localStorage.getItem(BOOT_KEY)) || 14000;
	private raf = 0;

	constructor(parent: HTMLElement = document.body) {
		this.canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;z-index:5;transition:opacity 450ms ease;pointer-events:none";
		parent.append(this.canvas);
		addEventListener("resize", this.resize);
		this.resize();
		this.raf = requestAnimationFrame(this.frame);
	}

	/** createKernel()'s progress. */
	progress = (p: BootProgress): void => {
		if (p.stage === "download") {
			const mb = (n: number) => (n / 1048576).toFixed(n < 10485760 ? 1 : 0);
			this.set(p.what === "kernel" ? "Downloading Linux" : "Downloading its first programs", p.total ? `${mb(p.loaded)} of ${mb(p.total)} MB` : "", (p.what === "kernel" ? 0.02 : 0.12) + 0.1 * (p.total ? p.loaded / p.total : 0));
		} else if (p.stage === "compile" || p.stage === "worker") this.set("Getting the processor ready", "", 0.22);
		else if (p.stage === "compiled") this.set("Getting the processor ready", "", 0.28);
		else if (p.stage === "memory" || p.stage === "instantiate") this.set("Setting up memory", "", 0.3);
		else if (p.stage === "start") { this.started = performance.now(); this.set("Starting the kernel", "", 0.32); }
	};

	/** The console's bytes: the kernel's messages, and after it starts init, only the kernel's (the rest is the console's shell). */
	output = (bytes: Uint8Array): void => {
		const s = this.dec.decode(bytes, { stream: true }).replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>78]/g, "");
		const parts = (this.partial + s).split(/\r?\n/);
		this.partial = parts.pop()!;
		for (let line of parts) {
			line = line.slice(line.lastIndexOf("\r") + 1).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").trimEnd();
			const kernel = /^\[\s*\d+\.\d+\]/.test(line);
			if (this.init && !kernel) continue;
			this.lines.push(line);
			if (kernel && line.includes("as init process")) { this.init = true; this.set("Starting services", "", 0.4); }
		}
		if (this.lines.length > LINES) this.lines.splice(0, this.lines.length - LINES);
	};

	/** A stage of its own (the desktop's). */
	set(stage: string, detail = "", at?: number): void {
		if (this.failed) return;
		this.stage = stage;
		this.detail = detail;
		if (at !== undefined) this.target = Math.max(this.target, at);
	}

	fail(why: string): void {
		this.set("VeilOS couldn't start", why);
		this.failed = true;
	}

	/** Ready: saves how long it took, fills the bar and fades out. */
	done(): void {
		if (this.started && !this.failed) localStorage.setItem(BOOT_KEY, String(Math.round(performance.now() - this.started)));
		this.target = 1;
		setTimeout(() => { this.canvas.style.opacity = "0"; shell.booting = false; }, 180);
		setTimeout(() => { cancelAnimationFrame(this.raf); removeEventListener("resize", this.resize); this.canvas.remove(); }, 180 + FADE_MS + 50);
	}

	private resize = (): void => {
		const dpr = Math.min(devicePixelRatio || 1, 2);
		this.canvas.width = Math.round(innerWidth * dpr);
		this.canvas.height = Math.round(innerHeight * dpr);
		this.bg = wallpaper(innerWidth, innerHeight, dpr);
	};

	private frame = (t: number): void => {
		this.raf = requestAnimationFrame(this.frame);
		// After the kernel starts the bar goes by time, easing toward 92% at the last boot's length.
		if (this.started && this.target < 1) {
			const k = (t - this.started) / this.expect;
			this.target = Math.max(this.target, Math.min(0.95, 0.32 + (0.6 * (1 - Math.exp(-2.2 * k))) / (1 - Math.exp(-2.2))));
		}
		this.shown += (this.target - this.shown) * 0.12;
		this.draw(t);
	};

	private draw(t: number): void {
		const g = this.g, dpr = this.canvas.width / innerWidth, w = innerWidth, h = innerHeight;
		g.setTransform(1, 0, 0, 1, 0, 0);
		if (this.bg) g.drawImage(this.bg, 0, 0); else { g.fillStyle = C.bg; g.fillRect(0, 0, this.canvas.width, this.canvas.height); }
		g.setTransform(dpr, 0, 0, dpr, 0, 0);
		const cx = w / 2;
		const top = Math.max(40, Math.min(h * 0.26, h / 2 - 150));

		// The ghost, breathing while it works.
		const s = 64, breath = this.failed ? 1 : 0.86 + 0.14 * Math.sin((t - this.t0) / 520);
		g.save();
		g.translate(cx - s / 2, top);
		g.scale(s / 32, s / 32);
		g.fillStyle = `rgba(233,233,241,${breath.toFixed(3)})`;
		g.fill(GHOST, "evenodd");
		g.restore();

		g.textAlign = "center";
		g.textBaseline = "alphabetic";
		g.fillStyle = C.text;
		g.font = font(22, 600);
		g.fillText("VeilOS", cx, top + s + 36);

		// The bar, and the stage under it.
		const bw = Math.min(260, w - 80), by = top + s + 58;
		g.fillStyle = "rgba(233,233,241,0.12)";
		g.beginPath(); g.roundRect(cx - bw / 2, by, bw, 4, 2); g.fill();
		g.fillStyle = this.failed ? "rgba(233,233,241,0.35)" : C.text;
		g.beginPath(); g.roundRect(cx - bw / 2, by, Math.max(4, bw * this.shown), 4, 2); g.fill();
		g.font = font(13, 500);
		g.fillStyle = this.failed ? C.text : C.muted;
		g.fillText(this.detail ? `${this.stage} · ${this.detail}` : this.stage, cx, by + 28, w - 40);

		// The console, newest at the bottom, fading out toward the top.
		const lh = 17, y0 = by + 56, y1 = h - 24;
		const rows = Math.floor((y1 - y0) / lh);
		if (rows < 2) return;
		const lw = Math.min(980, w - 48), lx = cx - lw / 2;
		const shown = this.lines.slice(-rows);
		g.textAlign = "left";
		g.font = MONO(11.5);
		const cw = g.measureText("0").width || 7;
		const cols = Math.max(8, Math.floor(lw / cw));
		for (let i = 0; i < shown.length; i++) {
			const fromBottom = shown.length - 1 - i;
			const a = Math.max(0, Math.min(1, (rows - fromBottom) / (rows * 0.6))) * (fromBottom === 0 ? 0.78 : 0.42);
			if (a <= 0.01) continue;
			let line = shown[i]!;
			if (line.length > cols) line = line.slice(0, cols - 1) + "…";
			g.fillStyle = `rgba(233,233,241,${a.toFixed(3)})`;
			g.fillText(line, lx, y1 - fromBottom * lh);
		}
	}
}
