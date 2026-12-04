// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// desktop.html: VeilOS with its desktop. Boots the Veil image (on
// several CPUs where the page is cross-origin isolated), takes wland's
// relay on vsock (the guest's Wayland apps), and runs the desktop
// (desktop.ts) in one canvas. URL options: ?cpus=N, ?mem=MiB, ?distro=NAME,
// ?wisp=URL (the network's relay), ?data=0 (no saved disk), ?profile (guest
// instruction samples, read with veil.vm.profile()). Opened by Veil:
// #relay=WSS-URL&key=KEY&carrier=MODULE-URL (its relay, with the HTTPS
// carrier raced against the WebSocket; in the hash, so never sent anywhere),
// &user=USERNAME&name=DISPLAY-NAME (the account in Linux is named after it),
// &theme=dark|light|system&accent=ID-OR-HEX (Veil's look, which the shell follows),
// &image=URL (the folder its disk images are served from), &mode=cli (a
// terminal only: its own saved disk, no desktop). Every machine mounts the
// shared folder (shared-fs.ts) at ~/Shared. It tells the
// page that framed it {veilVm: "ready" | "off" | "error" | "cmd", detail?} ("cmd": its tray's Veil menu, detail a
// HostCmd), and hears {veilVmShot} (send a picture) and {veilVmFull: boolean} (it shows this full screen).
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import { distros, kernelSmpUrl, kernelUrl } from "virtual:unkernel-kernel";
import { createEngine, createStreamLink, type Engine } from "wland/engine";
import wasmUrl from "wland/wland.wasm?url";
import { createKernel, type KernelHandle } from "../sdk.ts";
import { dataSizeCap } from "../config.ts";
import { acquireDiskLock } from "../data.ts";
import type { DiskSpec, NetSpec } from "../sdk.ts";
import { gpuSource, handleSource } from "../wayland/buffers.ts";
import { WAYLAND_PORT } from "../wayland.ts";
import { launch, linuxName, listApps, loadIcons, prestart, renameUser, SETTINGS_APP } from "./apps.ts";
import { BootScreen } from "./bootscreen.ts";
import { Desktop } from "./desktop.ts";
import { Renderer } from "./gl.ts";
import { Store, STORE_APP, storeIcon } from "./store.ts";
import { hostTheme } from "./shell/host.ts";
import { mountShell } from "./shell/mount.ts";
import { guest, shell } from "./shell/state.svelte.ts";
import { sharedFs } from "./shared-fs.ts";

const params = new URLSearchParams(location.search);
const hash = new URLSearchParams(location.hash.slice(1));
const canvas = document.getElementById("screen") as HTMLCanvasElement;
const status = document.getElementById("status")!;
const log = (line: string) => { console.log(line); };
const say = (s: string) => { status.textContent = s; };
const tell = (state: string, detail?: string, image?: Blob) => { if (parent !== window) parent.postMessage({ veilVm: state, detail, image }, location.origin); };

const hostMode = hash.get("theme");
if (hostMode === "dark" || hostMode === "light" || hostMode === "system") hostTheme.mode = hostMode;
hostTheme.accent = hash.get("accent");

addEventListener("online", () => { desk.online = true; desk.sync(); });
addEventListener("offline", () => { desk.online = false; desk.sync(); });
const boot = new BootScreen();
const r = new Renderer(canvas);
let vm: KernelHandle | null = null;
const desk = new Desktop(r, canvas, {
	launch: (app) => { if (vm) void launch(vm, app.exec, app.terminal).catch((e) => log(`launch ${app.id}: ${e}`)); },
	run: (cmd, terminal) => { if (vm) void launch(vm, cmd, terminal).catch((e) => log(`run: ${e}`)); },
	power: (what) => { if (what === "restart") location.reload(); else { void vm?.stop?.(); say("VeilOS is off. Reload the page to start it again."); status.hidden = false; tell("off"); } },
	log,
	...(parent !== window ? { host: (cmd: string) => tell("cmd", cmd) } : {}),
});
const cli = (hash.get("mode") ?? params.get("mode")) === "cli";
desk.kiosk = cli;
mountShell(() => desk.themed());
await document.fonts.load('500 13px "Geist Variable"').catch(() => {});
desk.resize();
canvas.focus();

let frameMs = 0;
let last = 0;
const loop = (t: number) => {
	if (last) frameMs = frameMs ? frameMs * 0.9 + (t - last) * 0.1 : t - last;
	last = t;
	desk.engine?.tick(t, Math.round(frameMs * 100) / 100);
	desk.render(t);
	requestAnimationFrame(loop);
};
requestAnimationFrame(loop);

// A picture of the screen for the page that framed it (its machine's card), 640 px wide. Drawn on the spot and
// taken in the same task (the canvas keeps no drawing buffer), as a hidden frame gets no animation frames.
addEventListener("message", (e) => {
	if (e.source !== parent || e.origin !== location.origin) return;
	if (e.data?.veilVmShot) void shot();
	if (typeof e.data?.veilVmFull === "boolean") { desk.hostFull = e.data.veilVmFull; desk.redraw(); }
});
async function shot(): Promise<void> {
	desk.redraw();
	desk.render(performance.now());
	const bmp = await createImageBitmap(canvas);
	const w = 640, h = Math.round((640 * bmp.height) / bmp.width);
	const c = new OffscreenCanvas(w, h);
	c.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
	bmp.close();
	tell("shot", undefined, await c.convertToBlob({ type: "image/webp", quality: 0.82 }));
}

// Dev only: ?preview shows the desktop with sample apps and no machine, for work on the shell.
if (import.meta.env.DEV && params.has("preview")) {
	await (await import("./preview.ts")).preview(desk, boot, log);
	await new Promise(() => {});
}

const hw = navigator.hardwareConcurrency || 2;
const isolated = globalThis.crossOriginIsolated === true;
const cpus = Number(params.get("cpus")) || (isolated && kernelSmpUrl ? Math.min(4, Math.max(1, hw >> 2)) : 1);
const name = params.get("distro") ?? "veil";
const distro = distros.find((d: { name: string }) => d.name === name) ?? distros.find((d: { name: string }) => d.name === "debian");
if (!distro) { tell("error", `no ${name} image in this build`); boot.fail(`no ${name} image in this build`); throw new Error(`no ${name} image in this build`); }
const imageBase = hash.get("image");
const distroUrl = imageBase ? new URL(distro.url.split("/").pop()!, imageBase).href : new URL(distro.url, location.href).href;

// Memory: Linux fills what it gets with file cache in time, so it is sized to the device
// (navigator.deviceMemory, which reports at most 8): 4 GiB from 8 GB up, 3 GiB on 4 GB.
const devMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
const memMiB = Number(params.get("mem")) || Math.min(cli ? 2048 : 4096, !devMem || devMem >= 8 ? 4096 : devMem >= 4 ? 3072 : 1536);
const diskName = cli ? "veil-cli" : "veil";

// The saved disk: the root's changes (installed apps, files, settings) in this browser's OPFS,
// as large as the site's storage quota allows, up to 64 GiB; it takes only what is written.
const disks: DiskSpec[] = [];
// Without isolation (no shared memory) the kernel runs on the page's thread, where OPFS's disk can't: IndexedDB's then.
const backend = isolated && typeof navigator.storage?.getDirectory === "function" ? "opfs" : "idb";
if (params.get("data") !== "0" && typeof indexedDB !== "undefined") {
	const lock = await acquireDiskLock(diskName);
	if (lock.held) {
		void navigator.storage.persist?.();
		const est = await navigator.storage.estimate?.().catch(() => undefined);
		const gib = Math.min(64, dataSizeCap(est));
		disks.push({ kind: "data", template: "bundled", mode: "persistent", backend, name: diskName, size: gib * 1073741824, optional: true } as DiskSpec);
	} else log("[desk] another tab has VeilOS open: this one keeps its changes in memory");
}

// The network: Veil's relay when Veil opens it (the WebSocket and the HTTPS carrier raced), else ?wisp=.
const relay = hash.get("relay");
const carrier = hash.get("carrier");
// Veil's transport setting: auto (both raced), ws (WebSocket only) or https (the carrier only).
const transport = hash.get("transport") ?? "auto";
const net: NetSpec | undefined = params.get("net") === "0" ? undefined : {
	kind: "net",
	backend: {
		kind: "wisp",
		servers: relay ? (transport === "https" && carrier ? [] : [relay]) : params.getAll("wisp").length ? params.getAll("wisp") : (await import("../net.ts")).DEFAULT_WISP_SERVERS.slice(),
		...(relay && carrier && transport !== "ws" ? { carried: { module: carrier, servers: [relay], relay: { wisp: relay, key: hash.get("key") ?? "" } } } : {}),
	},
};
if (location.hash) history.replaceState(null, "", location.pathname + location.search);

// The Linux account (uid 1000, "user" in the image) takes the Veil username: renamed at the first
// boot with it (renameUser), and named on the command line (kw.user) so the login shell and the
// Wayland relay use it from the start of every boot after.
const account = linuxName(hash.get("user") ?? params.get("user") ?? "");
const fullName = (hash.get("name") ?? "").replace(/[:,=\n]/g, " ").trim().slice(0, 64);
desk.userName = account || "user";
shell.fullName = fullName;
shell.info = { cpus, memMiB: memMiB, isolated, saved: disks.length > 0, cli };

addEventListener("unhandledrejection", (e) => { const why = String(e.reason?.message ?? e.reason); tell("error", why); boot.fail(why); });
vm = await createKernel({
	kernel: cpus > 1 ? kernelSmpUrl! : kernelUrl,
	cpus: cpus > 1 ? cpus : undefined,
	worker: isolated,
	distro: distroUrl,
	memoryMiB: memMiB,
	memoryFallbackMiB: [3072, 2048, 1024].filter((m) => m < memMiB),
	disks,
	cmdline: `console=hvc0 rdinit=/init kw.wayland=1${account ? ` kw.user=${account}` : ""}`,
	vsock: true,
	gl: !cli,
	gpu: !cli,
	mounts: params.get("shared") === "0" ? undefined : { "/media/shared": { fs: sharedFs(), timeout: 120000 } },
	shm: true,
	net,
	log,
	onOutput: boot.output,
	onProgress: boot.progress,
	...(params.has("profile") ? { profile: true } : {}),
});

// wland: one relay connection at a time; a new one (the relay restarted) gets a fresh compositor.
const listener = vm.vsock!.listen(WAYLAND_PORT);
const engine: Engine = await createEngine({
	link: createStreamLink(listener),
	wasm: wasmUrl,
	buffers: handleSource(vm),
	...(vm.gl?.gpu || vm.vk ? { gpu: gpuSource(vm.gl?.gpu, vm.vk, log) } : {}),
	decorations: "server",
	onEvent: (ev) => {
		desk.scene.handle(ev);
		if (ev.type === "open") { log("[desk] compositor open"); desk.output(); }
		else if (ev.type === "error") log(`[desk] wayland: ${ev.detail}`);
	},
});
desk.engine = engine;
desk.scene.engine = engine;
desk.output();
engine.start();

guest.exec = async (cmd, args, opts) => {
	const r = await vm!.exec(cmd, args, opts);
	const text = (v: unknown) => (typeof v === "string" ? v : v ? new TextDecoder().decode(v as Uint8Array) : "");
	return { stdout: text(r.stdout), stderr: text(r.stderr), exitCode: r.exitCode ?? -1 };
};
tell("ready");
// The guest answering: the system is up.
if (account) await renameUser(vm, account, fullName).catch((e) => log(`[desk] account: ${e}`));
else await vm.exec("true", []).catch(() => {});
boot.set(cli ? "Opening the terminal" : "Starting the desktop", "", 0.9);
void vm.exec("sh", ["-c", '[ -d /media/shared ] && { [ -e "$HOME/Shared" ] || [ -L "$HOME/Shared" ] || ln -s /media/shared "$HOME/Shared"; }'], { user: 1000 }).catch(() => {});
if (cli) {
	void launch(vm, "foot").catch((e) => log(`[desk] terminal: ${e}`));
	const shown = setInterval(() => { if ([...desk.scene.wins.values()].some((w) => w.mapped)) { clearInterval(shown); boot.done(); } }, 100);
	Object.assign(globalThis, { veil: { vm, desk, engine } });
	await new Promise(() => {});
}

// The start menu's apps, then their icons.
const refresh = async () => {
	try {
		const apps = await listApps(vm!);
		desk.apps = apps;
		const want = [...new Set(apps.map((a) => a.icon).filter((n) => n && !desk.icons.has(n)))];
		const icons = await loadIcons(vm!, want, Math.round(64 * Math.min(devicePixelRatio || 1, 2)));
		for (const [k, v] of icons) desk.icons.set(k, v);
		desk.redraw();
	} catch (e) {
		log(`[desk] apps: ${e}`);
	}
};
desk.addSheet(SETTINGS_APP, "settings");
desk.addShellApp(STORE_APP, await storeIcon(Math.round(64 * Math.min(devicePixelRatio || 1, 2))), () => new Store({ vm: vm!, apps: () => desk.apps, open: (a) => desk.start(a), refresh, log }));
await refresh();
boot.done();
setTimeout(() => void prestart(vm!).catch((e) => log(`[desk] prestart: ${e}`)), 4000);
setInterval(refresh, 60_000);
Object.assign(globalThis, { veil: { vm, desk, engine, refresh } });
