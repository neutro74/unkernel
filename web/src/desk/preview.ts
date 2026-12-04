// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// Dev only (main.ts, ?preview): the desktop with the image's apps and no
// machine behind it, so the shell, the Store and Settings can be looked at
// without booting. Programs "run" as nothing; the Store sees a few packages
// installed.
import type { KernelHandle } from "../sdk.ts";
import { SETTINGS_APP, type App } from "./apps.ts";
import type { BootScreen } from "./bootscreen.ts";
import type { Desktop } from "./desktop.ts";
import { guest } from "./shell/state.svelte.ts";
import { Store, STORE_APP, storeIcon } from "./store.ts";

const app = (id: string, name: string, generic: string, categories: string, terminal = false): App => ({
	id, name, generic, comment: generic, exec: id, icon: id, terminal, categories: categories.split(";"), wmClass: "", keywords: "",
});

const APPS: App[] = [
	app("chromium", "Chromium", "Web Browser", "Network;WebBrowser"),
	app("thunar", "Files", "File Manager", "System;FileManager"),
	app("foot", "Terminal", "Terminal", "System;TerminalEmulator"),
	app("org.xfce.mousepad", "Mousepad", "Text Editor", "Utility;TextEditor"),
	app("org.xfce.ristretto", "Ristretto", "Image Viewer", "Graphics;Viewer"),
	app("org.gnome.Evince", "Document Viewer", "PDF reader", "Office;Viewer"),
	app("mpv", "mpv", "Media Player", "AudioVideo;Player"),
	app("galculator", "Calculator", "Scientific calculator", "Utility;Calculator"),
	app("xarchiver", "Xarchiver", "Archive manager", "Utility;Archiving"),
	app("abiword", "AbiWord", "Word Processor", "Office;WordProcessor"),
	app("org.gnumeric.gnumeric", "Gnumeric", "Spreadsheet", "Office;Spreadsheet"),
	app("com.github.maoschanz.drawing", "Drawing", "Image editor", "Graphics"),
	app("geany", "Geany", "Integrated Development Environment", "Development;IDE"),
	app("xfce4-taskmanager", "Task Manager", "System monitor", "System;Monitor"),
	app("nvim", "Neovim", "Text Editor", "Utility;TextEditor", true),
	app("btop", "btop++", "System monitor", "System;Monitor", true),
];

const INSTALLED = ["chromium", "thunar", "foot", "mousepad", "ristretto", "evince", "mpv", "galculator", "abiword", "gnumeric", "geany", "git", "python3"];

export async function preview(desk: Desktop, boot: BootScreen, log: (s: string) => void): Promise<void> {
	const exec = async (cmd: string, args: string[]) => {
		const out = cmd === "dpkg-query" ? INSTALLED.map((p) => `ii ${p}`).join("\n") : "";
		void args;
		return { stdout: out, stderr: "", exitCode: 0 };
	};
	guest.exec = exec;
	const vm = { exec, spawn: () => { throw new Error("preview"); } } as unknown as KernelHandle;
	desk.apps = APPS;
	desk.addSheet(SETTINGS_APP, "settings");
	desk.addShellApp(STORE_APP, await storeIcon(Math.round(64 * Math.min(devicePixelRatio || 1, 2))), () => new Store({ vm, apps: () => desk.apps, open: (a) => desk.start(a), refresh: async () => {}, log }));
	boot.done();
	Object.assign(globalThis, { veil: { desk } });
}
