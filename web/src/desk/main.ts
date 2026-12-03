// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// desktop.html: Veil Linux with its desktop. Boots the Veil image (on
// several CPUs where the page is cross-origin isolated), takes wland's
// relay on vsock (the guest's Wayland apps), and runs the desktop
// (desktop.ts) in one canvas. URL options: ?cpus=N, ?mem=MiB, ?distro=NAME,
// ?wisp=URL (the network's relay), ?data=0 (no saved disk). Opened by Veil:
// #relay=WSS-URL&key=KEY&carrier=MODULE-URL (its relay, with the HTTPS
// carrier raced against the WebSocket; in the hash, so never sent anywhere).
import "@fontsource-variable/geist";
import { distros, kernelSmpUrl, kernelUrl } from "virtual:unkernel-kernel";
import { createEngine, createStreamLink, type Engine } from "wland/engine";
import wasmUrl from "wland/wland.wasm?url";
import { createKernel, type KernelHandle } from "../sdk.ts";
import { dataSizeCap } from "../config.ts";
import { acquireDiskLock } from "../data.ts";
import type { DiskSpec, NetSpec } from "../sdk.ts";
import { gpuSource, handleSource } from "../wayland/buffers.ts";
import { WAYLAND_PORT } from "../wayland.ts";
import { launch, listApps, loadIcons } from "./apps.ts";
import { Desktop } from "./desktop.ts";
import { Renderer } from "./gl.ts";

const params = new URLSearchParams(location.search);
const canvas = document.getElementById("screen") as HTMLCanvasElement;
const status = document.getElementById("status")!;
const log = (line: string) => { console.log(line); };
const say = (s: string) => { status.textContent = s; };

const r = new Renderer(canvas);
let vm: KernelHandle | null = null;
const desk = new Desktop(r, canvas, {
	launch: (app) => { if (vm) void launch(vm, app.exec, app.terminal).catch((e) => log(`launch ${app.id}: ${e}`)); },
	run: (cmd, terminal) => { if (vm) void launch(vm, cmd, terminal).catch((e) => log(`run: ${e}`)); },
	power: (what) => { if (what === "restart") location.reload(); else { void vm?.stop?.(); say("Veil Linux is off. Reload the page to start it again."); status.hidden = false; } },
	log,
});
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

const hw = navigator.hardwareConcurrency || 2;
const isolated = globalThis.crossOriginIsolated === true;
const cpus = Number(params.get("cpus")) || (isolated && kernelSmpUrl ? Math.min(4, Math.max(1, hw >> 2)) : 1);
const name = params.get("distro") ?? "veil";
const distro = distros.find((d: { name: string }) => d.name === name) ?? distros.find((d: { name: string }) => d.name === "debian");
if (!distro) throw new Error(`no ${name} image in this build`);

// Memory: Linux fills what it gets with file cache in time, so it is sized to the device
// (navigator.deviceMemory, which reports at most 8): 4 GiB from 8 GB up, 3 GiB on 4 GB.
const devMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
const memMiB = Number(params.get("mem")) || (!devMem || devMem >= 8 ? 4096 : devMem >= 4 ? 3072 : 1536);

// The saved disk: the root's changes (installed apps, files, settings) in this browser's OPFS,
// as large as the site's storage quota allows, up to 64 GiB; it takes only what is written.
const disks: DiskSpec[] = [];
if (params.get("data") !== "0" && typeof navigator.storage?.getDirectory === "function") {
	const lock = await acquireDiskLock("veil");
	if (lock.held) {
		void navigator.storage.persist?.();
		const est = await navigator.storage.estimate?.().catch(() => undefined);
		const gib = Math.min(64, dataSizeCap(est));
		disks.push({ kind: "data", template: "bundled", mode: "persistent", backend: "opfs", name: "veil", size: gib * 1073741824, optional: true } as DiskSpec);
	} else log("[desk] another tab has Veil Linux open: this one keeps its changes in memory");
}

// The network: Veil's relay when Veil opens it (the WebSocket and the HTTPS carrier raced), else ?wisp=.
const hash = new URLSearchParams(location.hash.slice(1));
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

say("Starting Veil Linux…");
vm = await createKernel({
	kernel: cpus > 1 ? kernelSmpUrl! : kernelUrl,
	cpus: cpus > 1 ? cpus : undefined,
	worker: true,
	distro: new URL(distro.url, location.href).href,
	memoryMiB: memMiB,
	memoryFallbackMiB: [3072, 2048, 1024].filter((m) => m < memMiB),
	disks,
	cmdline: "console=hvc0 rdinit=/init kw.wayland=1",
	vsock: true,
	gl: true,
	gpu: true,
	shm: true,
	net,
	log,
	onOutput: () => {},
});
say("");
status.hidden = true;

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

// The start menu's apps, then their icons.
const refresh = async () => {
	try {
		const apps = await listApps(vm!);
		desk.apps = apps;
		const want = [...new Set(apps.map((a) => a.icon).filter((n) => n && !desk.icons.has(n)))];
		const icons = await loadIcons(vm!, want, Math.round(64 * Math.min(devicePixelRatio || 1, 2)));
		for (const [k, v] of icons) desk.icons.set(k, v);
		desk.toggleMenu(false);
	} catch (e) {
		log(`[desk] apps: ${e}`);
	}
};
await refresh();
setInterval(refresh, 60_000);
Object.assign(globalThis, { veil: { vm, desk, engine, refresh } });
