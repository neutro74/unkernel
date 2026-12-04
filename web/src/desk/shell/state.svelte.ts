// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// What the shell shows (the desktop keeps it current) and what it can ask
// the desktop to do (the desktop sets `act`). The shell never touches the
// window manager or the guest itself.
import type { App } from "../apps.ts";

export interface DockWin {
	key: string;
	title: string;
	minimized: boolean;
}

export interface DockItem {
	key: string;
	name: string;
	icon: string;
	app?: App;
	wins: DockWin[];
	pinned: boolean;
	launching: boolean;
	/** One of its windows has the focus. */
	active: boolean;
}

export interface MenuItem {
	label?: string;
	icon?: string;
	hint?: string;
	danger?: boolean;
	disabled?: boolean;
	checked?: boolean;
	sep?: boolean;
	heading?: string;
	action?: () => void;
}

export interface Menu {
	key: number;
	x: number;
	y: number;
	items: MenuItem[];
	/** Opens upwards from y (a menu from the dock). */
	above?: boolean;
	align?: "left" | "right";
}

export interface Toast {
	id: number;
	title: string;
	body?: string;
	icon?: string;
	action?: { label: string; run: () => void };
	until: number;
}

export type Sheet = "settings" | "store" | null;

export const shell = $state({
	kiosk: false,
	/** The boot screen is up: the taskbar waits under it. */
	booting: true,
	/** A full-screen window has the focus: the dock steps aside. */
	hidden: false,
	dock: [] as DockItem[],
	apps: [] as { app: App; icon: string }[],
	pins: [] as string[],
	launcher: false,
	quick: false,
	calendar: false,
	menu: null as Menu | null,
	toasts: [] as Toast[],
	sheet: null as Sheet,
	settingsPage: "home",
	user: "user",
	fullName: "",
	online: true,
	/** Framed by Veil: its menu and controls are in the tray. */
	host: false,
	hostFull: false,
	/** Updates the Store found (its badge). */
	updates: 0,
	/** Store jobs running (the dock's progress). */
	busy: 0,
	clock: Date.now(),
	/** The machine, for About. */
	info: { cpus: 1, memMiB: 0, isolated: false, saved: false, cli: false },
	/** Notifications that came while quiet (quick settings lists them). */
	missed: [] as Omit<Toast, "until">[],
});

export interface ExecResult { stdout: string; stderr: string; exitCode: number }

/** Runs a program in the guest (main.ts sets it once the system is up). */
export const guest: { exec: ((cmd: string, args: string[], opts?: { user?: number; input?: string }) => Promise<ExecResult>) | null } = { exec: null };

/** Runs `script` with sh in the guest as the desktop's user (or root), `args` as $1..., its output trimmed; throws on failure. */
export async function sh(script: string, opts: { root?: boolean; input?: string; args?: string[] } = {}): Promise<string> {
	if (!guest.exec) throw new Error("VeilOS is still starting");
	const env = 'export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin; [ -n "$HOME" ] && [ "$HOME" != / ] || export HOME="$(getent passwd "$(id -u)" | cut -d: -f6)"\n';
	const r = await guest.exec("sh", ["-c", env + script, "sh", ...(opts.args ?? [])], { user: opts.root ? 0 : 1000, input: opts.input });
	if (r.exitCode !== 0) throw new Error((r.stderr || r.stdout).trim() || `exit ${r.exitCode}`);
	return r.stdout.trim();
}

export interface Actions {
	start(app: App): void;
	activate(key: string): void;
	focusWin(key: string): void;
	closeWin(key: string): void;
	pin(id: string, on: boolean): void;
	movePin(id: string, to: number): void;
	showDesktop(): void;
	power(what: "restart" | "shutdown"): void;
	host(cmd: "shards" | "machines" | "fullscreen" | "restart" | "off"): void;
	/** Where the dock's entry for `key` is on screen (the minimize animation's target). */
	entryRect?(key: string): DOMRect | null;
	/** The shell is done with the keyboard: the desktop's canvas takes it back. */
	refocus(): void;
	search(query: string): App[];
	openStore(query?: string): void;
	/** The dock goes back to the apps it came with. */
	resetPins(): void;
	/** The dock entry's menu, at x, y (above it). */
	entryMenu(key: string, x: number, y: number): void;
}

export const act: Actions = {
	start() {}, activate() {}, focusWin() {}, closeWin() {}, pin() {}, movePin() {}, showDesktop() {}, power() {}, host() {},
	refocus() {}, search: () => [], openStore() {}, resetPins() {}, entryMenu() {},
};

let menuSeq = 0;
export function openMenu(m: Omit<Menu, "key">): void {
	shell.menu = { ...m, key: ++menuSeq };
}

let toastSeq = 0;
export function toast(t: Omit<Toast, "id" | "until"> & { ms?: number }, quiet = false): void {
	const id = ++toastSeq;
	if (quiet) { shell.missed = [...shell.missed.slice(-19), { ...t, id }]; return; }
	shell.toasts = [...shell.toasts.slice(-3), { ...t, id, until: Date.now() + (t.ms ?? 5000) }];
	setTimeout(() => { shell.toasts = shell.toasts.filter((x) => x.id !== id); }, t.ms ?? 5000);
}

/** Closes every popover (the launcher, quick settings, the calendar, a menu). */
export function closePopovers(): void {
	shell.launcher = false;
	shell.quick = false;
	shell.calendar = false;
	shell.menu = null;
}
