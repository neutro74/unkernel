// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// The Store: Debian's desktop apps (the catalog guest/distro/veil/
// store-catalog.py makes) to install and remove, and the system's updates,
// in a window the desktop draws (desktop.ts ShellApp). apt does the work, as
// root, one job at a time, its progress read from APT::Status-Fd. The image
// carries package lists, so an install needs no download of them first;
// when they are too old for the mirror (a 404), the lists are refreshed and
// the install tried again. Updates are each machine's own: apt says which
// are pending, and the time of the last check is a stamp file in the guest
// (CHECKED). They are checked at most once a day while the Store is open,
// and on demand; "Update all" refreshes lists older than an hour first.
import type { KernelHandle } from "../sdk.ts";
import type { App } from "./apps.ts";
import type { ShellApp } from "./desktop.ts";
import { C, fit, font, glyph, type Glyph } from "./ui.ts";
import { veilIconBitmap } from "./shell/icons.ts";
import catalogUrl from "./store/catalog.json?url";
import atlasUrl from "./store/icons.webp?url";

type Ctx = OffscreenCanvasRenderingContext2D;

interface Item {
	id: string;
	/** Name, summary, package, category, description, keywords, its .desktop file's name, installed size (KiB), icon index. */
	n: string;
	s: string;
	p: string;
	c: string;
	d: string;
	k: string;
	l: string;
	z: number;
	x: number;
}

interface Catalog {
	icon: number;
	cols: number;
	popular: string[];
	/** The "For developers" row (store-catalog.py DEV). */
	dev?: string[];
	apps: Item[];
}

export interface StoreHost {
	vm: KernelHandle;
	apps(): App[];
	open(app: App): void;
	/** Reads the guest's apps again (after an install or removal). */
	refresh(): Promise<void>;
	log(line: string): void;
}

type Page =
	| { kind: "home" }
	| { kind: "cat"; name: string }
	| { kind: "installed" }
	| { kind: "updates" }
	| { kind: "search" }
	| { kind: "app"; id: string; back: Page };

type JobKind = "install" | "remove" | "check" | "upgrade";
interface Job {
	kind: JobKind;
	pkg: string;
	name: string;
	state: "queued" | "running" | "failed";
	progress: number;
	status: string;
	downloaded: boolean;
	error?: string;
}

type Hit = { id: string; x: number; y: number; w: number; h: number; act?: () => void; cursor?: string };
type Upgrade = { pkg: string; from: string; to: string };

export const STORE_APP: App = {
	id: "veil-store", name: "Store", generic: "App Store", comment: "Install apps and updates", exec: "", icon: "veil-store",
	terminal: false, categories: ["System"], wmClass: "", keywords: "apps software install update upgrade package",
};

const CATS = ["Internet", "Development", "Graphics", "Multimedia", "Office", "Games", "System", "Utilities"];
const CAT_GLYPH: Record<string, Glyph> = { Internet: "globe", Development: "terminal", Graphics: "edit", Multimedia: "volume", Office: "edit", Games: "ghost", System: "settings", Utilities: "apps" };
const SIDE = 216, HEAD = 66, PAD = 26, GAP = 12, CARD_H = 84, CARD_MIN = 300;
const DAY = 86_400_000;
const CHECKED = "/var/lib/apt/veil-checked";
const APT = "exec apt-get -q -o APT::Status-Fd=1 -o Dpkg::Use-Pty=0 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold";

const ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const inside = (h: Hit, x: number, y: number) => x >= h.x && y >= h.y && x < h.x + h.w && y < h.y + h.h;
const size = (kib: number) => (kib >= 1024 * 1024 ? `${(kib / 1048576).toFixed(1)} GB` : kib >= 1024 ? `${Math.round(kib / 1024)} MB` : `${Math.max(1, kib)} KB`);
const ago = (ms: number) => {
	const m = Math.round((Date.now() - ms) / 60_000);
	return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

function wrap(g: Ctx, text: string, width: number): string[] {
	const out: string[] = [];
	for (const para of text.split("\n")) {
		let line = "";
		for (const word of para.split(" ")) {
			const next = line ? `${line} ${word}` : word;
			if (line && g.measureText(next).width > width) { out.push(line); line = word; } else line = next;
		}
		out.push(line);
	}
	return out;
}

export class Store implements ShellApp {
	readonly size = { w: 1100, h: 720, minW: 780, minH: 480 };
	invalidate = () => {};

	private host: StoreHost;
	private cat: Catalog | null = null;
	private atlas: ImageBitmap | null = null;
	private byId = new Map<string, Item>();
	private byCat = new Map<string, Item[]>();
	private loadError = "";
	private installed: Set<string> | null = null;
	private page: Page = { kind: "home" };
	private beforeSearch: Page = { kind: "home" };
	private query = "";
	private scrolls = new Map<string, number>();
	private contentH = 0;
	private hits: Hit[] = [];
	private hover = "";
	private pageT0 = -1e9;
	private jobs: Job[] = [];
	private running = false;
	private updates: Upgrade[] | null = null;
	private checked = 0;
	private notice: { text: string; until: number } | null = null;
	private spinning = false;
	private W = 0;
	private H = 0;
	/** Content drawing: the y the page's 0 is at, and the visible band. */
	private oy = 0;
	private top = HEAD;

	constructor(host: StoreHost) {
		this.host = host;
		void this.load();
	}

	title(): string {
		return "Store";
	}

	// ---- data

	private async load(): Promise<void> {
		try {
			const [cat, atlas] = await Promise.all([
				fetch(catalogUrl).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<Catalog>; }),
				fetch(atlasUrl).then((r) => r.blob()).then((b) => createImageBitmap(b)),
			]);
			const rank = new Map(cat.popular.map((id, i) => [id, i]));
			for (const a of cat.apps) this.byId.set(a.id, a);
			for (const c of CATS) {
				this.byCat.set(c, cat.apps.filter((a) => a.c === c).sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || a.n.localeCompare(b.n)));
			}
			this.cat = cat;
			this.atlas = atlas;
		} catch (e) {
			this.loadError = `The app catalog did not load (${e instanceof Error ? e.message : e}).`;
		}
		this.invalidate();
		await this.scan();
		await this.listUpgrades().catch((e) => this.host.log(`[store] updates: ${e}`));
		this.invalidate();
		if (Date.now() - this.checked > DAY) this.enqueue("check", "", "Updates");
	}

	/** The guest's installed packages. */
	private async scan(): Promise<void> {
		try {
			const r = await this.host.vm.exec("dpkg-query", ["-W", "-f=${db:Status-Abbrev}${Package}\\n"], { user: 1000 });
			this.installed = new Set(String(r.stdout).split("\n").filter((l) => l.startsWith("ii")).map((l) => l.slice(3).trim()));
		} catch (e) {
			this.host.log(`[store] dpkg-query: ${e}`);
			this.installed ??= new Set();
		}
		this.invalidate();
	}

	private launchable(a: Item): App | undefined {
		const apps = this.host.apps();
		const ids = [a.l, a.id.replace(/\.desktop$/, "")].filter(Boolean).map((x) => x.toLowerCase());
		return apps.find((x) => ids.includes(x.id.toLowerCase()));
	}

	private search(text: string): Item[] {
		const t = text.trim().toLowerCase();
		if (!t || !this.cat) return [];
		const score = (a: Item) => {
			const n = a.n.toLowerCase();
			if (n.startsWith(t)) return 0;
			if (n.split(/[\s-]+/).some((w) => w.startsWith(t))) return 1;
			if (n.includes(t)) return 2;
			if (`${a.k} ${a.p}`.toLowerCase().includes(t)) return 3;
			if (a.s.toLowerCase().includes(t)) return 4;
			return 9;
		};
		const rank = new Map(this.cat.popular.map((id, i) => [id, i]));
		return this.cat.apps.map((a) => [a, score(a)] as const).filter(([, s]) => s < 9)
			.sort((x, y) => x[1] - y[1] || (rank.get(x[0].id) ?? 1e9) - (rank.get(y[0].id) ?? 1e9) || x[0].n.length - y[0].n.length)
			.slice(0, 150).map(([a]) => a);
	}

	// ---- jobs

	private jobFor(pkg: string): Job | undefined {
		return this.jobs.find((j) => j.pkg === pkg && (j.kind === "install" || j.kind === "remove"));
	}

	private enqueue(kind: JobKind, pkg: string, name: string): void {
		this.jobs = this.jobs.filter((j) => !(j.state === "failed" && j.pkg === pkg && j.kind === kind));
		if (this.jobs.some((j) => j.kind === kind && j.pkg === pkg)) return;
		this.jobs.push({ kind, pkg, name, state: "queued", progress: 0, status: "Waiting", downloaded: false });
		this.invalidate();
		void this.pump();
	}

	private async pump(): Promise<void> {
		if (this.running) return;
		const j = this.jobs.find((x) => x.state === "queued");
		if (!j) return;
		this.running = true;
		j.state = "running";
		j.status = j.kind === "check" ? "Checking for updates" : "Starting";
		this.invalidate();
		let ok = true;
		try {
			await this.run(j);
		} catch (e) {
			ok = false;
			j.state = "failed";
			j.error = e instanceof Error ? e.message : String(e);
			const verb = { install: "install", remove: "remove", check: "check for updates", upgrade: "update" }[j.kind];
			this.say(`Couldn't ${verb}${j.pkg ? ` ${j.name}` : ""}: ${j.error}`);
			this.host.log(`[store] ${j.kind} ${j.pkg}: ${j.error}${e instanceof AptError ? `\n${e.output.split("\n").slice(-20).join("\n")}` : ""}`);
		}
		this.jobs = this.jobs.filter((x) => x !== j || !ok);
		this.running = false;
		if (ok && j.kind === "install") this.say(`${j.name} is installed`);
		if (j.kind !== "check") {
			await this.scan();
			await this.host.refresh().catch(() => {});
		}
		this.invalidate();
		void this.pump();
	}

	private async run(j: Job): Promise<void> {
		switch (j.kind) {
			case "install":
				await this.attempt(j, `install -y --no-install-recommends ${q(j.pkg)}`);
				return;
			case "remove":
				await this.attempt(j, `remove -y --autoremove ${q(j.pkg)}`);
				return;
			case "check":
				await this.apt(j, "update", "Checking for updates");
				await this.host.vm.exec("touch", [CHECKED], { user: 0 });
				await this.listUpgrades();
				return;
			case "upgrade":
				if (Date.now() - this.checked > 3_600_000) {
					await this.apt(j, "update", "Checking for updates");
					await this.host.vm.exec("touch", [CHECKED], { user: 0 });
				}
				await this.attempt(j, "-y --with-new-pkgs upgrade");
				await this.listUpgrades();
		}
	}

	/**
	 * An apt-get run, and once more after fixing what stopped it: package lists too old for the mirror (a 404) are
	 * refreshed, and packages a failed or interrupted run left half set up are finished (dpkg --configure -a).
	 */
	private async attempt(j: Job, args: string): Promise<void> {
		try {
			await this.apt(j, args);
		} catch (e) {
			if (!(e instanceof AptError)) throw e;
			if (/404\s+Not Found|Failed to fetch|Unable to fetch some archives|Unable to locate package|has no installation candidate/.test(e.output)) {
				await this.apt(j, "update", "Refreshing the package lists");
			} else if (/returned an error code|dpkg was interrupted|half[- ]configured|--configure -a/.test(e.output)) {
				this.host.log(`[store] ${e.message}: finishing with dpkg --configure -a`);
				j.status = "Finishing setup";
				this.invalidate();
				const r = await this.host.vm.exec("sh", ["-c", "dpkg --configure -a 2>&1 | tail -20"], { user: 0, env: { DEBIAN_FRONTEND: "noninteractive", LC_ALL: "C" } });
				if (r.exitCode) this.host.log(`[store] dpkg --configure -a: ${String(r.stdout).trim()}`);
			} else throw e;
			await this.apt(j, args);
		}
	}

	/** What apt would update, from the lists as they are, and when they were last checked. */
	private async listUpgrades(): Promise<void> {
		const r = await this.host.vm.exec("sh", ["-c", `stat -c %Y ${CHECKED} 2>/dev/null || echo 0; apt list --upgradable 2>/dev/null`], { user: 1000, env: { LC_ALL: "C" } });
		const lines = String(r.stdout).split("\n");
		this.checked = Number(lines.shift()) * 1000 || 0;
		const list: Upgrade[] = [];
		for (const line of lines) {
			const m = /^([^/\s]+)\/\S+\s+(\S+)\s+\S+\s+\[upgradable from: ([^\]]+)\]/.exec(line);
			if (m) list.push({ pkg: m[1]!, to: m[2]!, from: m[3]! });
		}
		this.updates = list;
	}

	/** apt-get, as root, its progress into `j`. Rejects with an AptError (its output) when it fails. */
	private async apt(j: Job, args: string, phase?: string): Promise<void> {
		j.downloaded = false;
		j.progress = 0;
		if (phase) j.status = phase;
		this.invalidate();
		const p = await this.host.vm.spawn("sh", ["-c", `${APT} ${args} 2>&1`], { pty: false, user: 0, env: { DEBIAN_FRONTEND: "noninteractive", LC_ALL: "C" } });
		void p.stderr.cancel();
		const tail: string[] = [];
		const reader = p.stdout.getReader();
		const dec = new TextDecoder();
		let buf = "";
		const line = (l: string) => {
			const m = /^(dlstatus|pmstatus):[^:]*:([\d.]+):(.*)$/.exec(l);
			if (!m) { if (l.trim()) { tail.push(l); if (tail.length > 40) tail.shift(); } return; }
			const pct = Math.min(1, Number(m[2]) / 100);
			const installing = j.kind === "install" || j.kind === "remove" || j.kind === "upgrade";
			if (m[1] === "dlstatus") {
				j.downloaded = true;
				j.progress = installing && !phase ? pct * 0.45 : pct;
				if (!phase) j.status = "Downloading";
			} else {
				j.progress = j.downloaded ? 0.45 + 0.55 * pct : pct;
				j.status = j.kind === "remove" ? "Removing" : j.kind === "upgrade" ? "Updating" : "Installing";
			}
			this.invalidate();
		};
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			buf += dec.decode(value, { stream: true });
			let i;
			while ((i = buf.indexOf("\n")) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); }
		}
		if (buf) line(buf);
		const end = await p.ended;
		if (end.type === "exit" && end.code === 0) return;
		const out = tail.join("\n");
		const err = [...tail].reverse().find((l) => l.startsWith("E: "))?.slice(3) ?? tail.at(-1) ?? "apt-get failed";
		throw new AptError(/Temporary failure resolving|Could not resolve|Network is unreachable/.test(out) ? "no connection to Debian's servers" : /Could not get lock|is held by process/.test(out) ? "another program is installing (apt is busy)" : err, out);
	}

	private say(text: string): void {
		this.notice = { text, until: performance.now() + 7000 };
		setTimeout(() => this.invalidate(), 7100);
		this.invalidate();
	}

	// ---- navigation

	private go(p: Page): void {
		this.page = p;
		if (p.kind === "app") this.scrolls.set(this.scrollKey(), 0);
		this.pageT0 = performance.now();
		this.hover = "";
		this.invalidate();
	}

	private back(): void {
		if (this.page.kind === "app") this.go(this.page.back);
		else if (this.page.kind === "search") { this.query = ""; this.go(this.beforeSearch); }
	}

	private scrollKey(): string {
		const p = this.page;
		return p.kind === "cat" ? `cat:${p.name}` : p.kind === "app" ? `app:${p.id}` : p.kind;
	}

	private setQuery(text: string): void {
		if (this.page.kind !== "search") this.beforeSearch = this.page.kind === "app" ? this.page.back : this.page;
		this.query = text;
		this.scrolls.set("search", 0);
		if (!text) { this.go(this.beforeSearch); return; }
		if (this.page.kind !== "search") this.go({ kind: "search" });
		else this.invalidate();
	}

	// ---- input

	pointer(kind: "move" | "down" | "up" | "leave", x: number, y: number, button: number): string {
		if (kind === "leave") { if (this.hover) { this.hover = ""; this.invalidate(); } return "default"; }
		let h: Hit | undefined;
		for (let i = this.hits.length - 1; i >= 0; i--) if (inside(this.hits[i]!, x, y)) { h = this.hits[i]; break; }
		const id = h?.act ? h.id : "";
		if (id !== this.hover) { this.hover = id; this.invalidate(); }
		if (kind === "down") {
			if (button === 3) this.back();
			else if (button === 0) h?.act?.();
		}
		return h?.cursor ?? "default";
	}

	wheel(dy: number): void {
		const k = this.scrollKey();
		const max = Math.max(0, this.contentH - (this.H - this.top) + 24);
		const s = Math.max(0, Math.min(max, (this.scrolls.get(k) ?? 0) + dy));
		if (s !== this.scrolls.get(k)) { this.scrolls.set(k, s); this.invalidate(); }
	}

	key(ev: KeyboardEvent): void {
		if (ev.key === "Escape") { if (this.query) this.setQuery(""); else this.back(); return; }
		if (ev.key === "Backspace") {
			if (this.query) this.setQuery(ev.ctrlKey ? "" : this.query.slice(0, -1));
			else this.back();
			return;
		}
		if (ev.key === "Enter" && this.page.kind === "search") {
			const first = this.search(this.query)[0];
			if (first) this.go({ kind: "app", id: first.id, back: this.page });
			return;
		}
		if (ev.key === "PageDown" || ev.key === "PageUp") { this.wheel((ev.key === "PageDown" ? 1 : -1) * (this.H - this.top - 60)); return; }
		if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { this.wheel(ev.key === "ArrowDown" ? 60 : -60); return; }
		if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) this.setQuery(this.query + ev.key);
	}

	animating(t: number): boolean {
		return t - this.pageT0 < 220 || this.spinning || (!this.cat && !this.loadError);
	}

	// ---- drawing

	draw(g: Ctx, W: number, H: number, t: number): void {
		this.W = W;
		this.H = H;
		this.hits = [];
		this.spinning = false;
		g.fillStyle = C.surface;
		g.fillRect(0, 0, W, H);
		this.drawSide(g, H, t);
		const x = SIDE + PAD, w = W - SIDE - 2 * PAD;
		this.drawHead(g, x, w);

		this.top = HEAD;
		const k = ease((t - this.pageT0) / 200);
		const scroll = this.scrolls.get(this.scrollKey()) ?? 0;
		this.oy = HEAD + 4 - scroll + (1 - k) * 10;
		g.save();
		g.beginPath();
		g.rect(SIDE, HEAD, W - SIDE, H - HEAD);
		g.clip();
		g.globalAlpha = k;
		g.translate(0, this.oy);
		this.contentH = this.drawPage(g, x, w, t);
		g.restore();

		const view = H - HEAD;
		const max = Math.max(0, this.contentH - view + 24);
		if (scroll > max) { this.scrolls.set(this.scrollKey(), max); this.invalidate(); }
		if (this.contentH + 24 > view) {
			const th = Math.max(40, (view * view) / (this.contentH + 24));
			const ty = HEAD + (view - th) * (scroll / Math.max(1, max));
			g.fillStyle = "rgba(233, 233, 241, 0.16)";
			g.beginPath();
			g.roundRect(W - 8, ty + 4, 4, th - 8, 2);
			g.fill();
		}
		// The header's edge once the page scrolls under it.
		if (scroll > 2) { g.fillStyle = C.line; g.fillRect(SIDE, HEAD - 1, W - SIDE, 1); }
		if (this.notice && performance.now() < this.notice.until) this.drawNotice(g, this.notice.text);
	}

	/** A hit in page coordinates, kept only where the page is visible. */
	private hit(id: string, x: number, y: number, w: number, h: number, act?: () => void, cursor?: string): void {
		const y0 = Math.max(this.top, y + this.oy), y1 = Math.min(this.H, y + this.oy + h);
		if (y1 > y0) this.hits.push({ id, x, y: y0, w, h: y1 - y0, act, cursor });
	}

	private visible(y: number, h: number): boolean {
		return y + this.oy + h > this.top && y + this.oy < this.H;
	}

	private icon(g: Ctx, a: Item | undefined, x: number, y: number, s: number): void {
		const cat = this.cat;
		if (a && cat && this.atlas && a.x >= 0) {
			const n = cat.icon;
			// Half a texel in from the cell's edge, so scaling never samples the next icon on the sheet.
			g.drawImage(this.atlas, (a.x % cat.cols) * n + 0.5, Math.floor(a.x / cat.cols) * n + 0.5, n - 1, n - 1, x, y, s, s);
			return;
		}
		g.fillStyle = C.raised;
		g.beginPath();
		g.roundRect(x, y, s, s, s * 0.22);
		g.fill();
		g.strokeStyle = C.muted;
		glyph(g, "apps", x + s * 0.25, y + s * 0.25, s * 0.5);
	}

	private spinner(g: Ctx, cx: number, cy: number, r: number, t: number): void {
		this.spinning = true;
		g.save();
		g.lineWidth = 2;
		g.lineCap = "round";
		g.strokeStyle = C.line2;
		g.beginPath();
		g.arc(cx, cy, r, 0, Math.PI * 2);
		g.stroke();
		g.strokeStyle = C.text;
		const a = (t / 160) % (Math.PI * 2);
		g.beginPath();
		g.arc(cx, cy, r, a, a + Math.PI * 0.6);
		g.stroke();
		g.restore();
	}

	/** A button (page coordinates unless `fixed`); returns its width. */
	private pill(g: Ctx, id: string, label: string, x: number, y: number, kind: "primary" | "secondary" | "danger" | "quiet", act?: () => void, opts: { w?: number; h?: number; fixed?: boolean } = {}): number {
		g.font = font(13, 600);
		const h = opts.h ?? 32;
		const w = opts.w ?? Math.max(84, g.measureText(label).width + 32);
		const on = this.hover === id && !!act;
		const bg = kind === "primary" ? (on ? (C.dark ? "#ffffff" : "#2a2a2e") : C.text) : kind === "secondary" ? (on ? (C.dark ? "#2e2f40" : "#e4e4e8") : C.raised) : kind === "danger" ? (on ? "rgba(229, 72, 77, 0.16)" : "rgba(229, 72, 77, 0.07)") : "transparent";
		g.fillStyle = bg;
		g.beginPath();
		g.roundRect(x, y, w, h, h / 2);
		g.fill();
		if (kind === "danger" || kind === "quiet") { g.strokeStyle = kind === "danger" ? "rgba(229, 72, 77, 0.45)" : C.line2; g.lineWidth = 1; g.stroke(); }
		g.fillStyle = kind === "primary" ? C.bg : kind === "danger" ? (C.dark ? "#ff9a9d" : "#c4373c") : kind === "quiet" ? C.muted : C.text;
		g.textAlign = "center";
		g.fillText(label, x + w / 2, y + h / 2 + 0.5);
		g.textAlign = "left";
		if (act) {
			if (opts.fixed) this.hits.push({ id, x, y, w, h, act });
			else this.hit(id, x, y, w, h, act);
		}
		return w;
	}

	private progress(g: Ctx, j: Job, x: number, y: number, w: number, h: number): void {
		g.fillStyle = C.raised;
		g.beginPath();
		g.roundRect(x, y, w, h, h / 2);
		g.fill();
		if (j.state === "running" && j.progress > 0) {
			g.save();
			g.clip();
			g.fillStyle = "rgba(233, 233, 241, 0.24)";
			g.fillRect(x, y, w * j.progress, h);
			g.restore();
		}
		g.font = font(12.5, 600);
		g.fillStyle = C.text;
		g.textAlign = "center";
		g.fillText(j.state === "queued" ? "Waiting" : j.progress > 0 ? `${Math.round(j.progress * 100)}%` : j.kind === "remove" ? "Removing" : "Starting", x + w / 2, y + h / 2 + 0.5);
		g.textAlign = "left";
	}

	/** An app's main button, right-aligned at `right`; returns its width. */
	private action(g: Ctx, a: Item, right: number, cy: number, big = false): number {
		const h = big ? 36 : 32;
		const y = cy - h / 2;
		const j = this.jobFor(a.p);
		if (j && j.state !== "failed") {
			const w = big ? 140 : 96;
			this.progress(g, j, right - w, y, w, h);
			return w;
		}
		const id = `act:${a.id}`;
		const opts = { h, w: big ? 120 : undefined };
		if (!this.installed) {
			const w = big ? 120 : 84;
			this.spinner(g, right - w / 2, cy, 8, performance.now());
			return w;
		}
		if (this.installed.has(a.p)) {
			const app = this.launchable(a);
			const label = app ? "Open" : "Installed";
			const w = opts.w ?? Math.max(84, (g.font = font(13, 600), g.measureText(label).width + 32));
			return this.pill(g, id, label, right - w, y, app ? "secondary" : "quiet", app ? () => this.host.open(app) : undefined, opts);
		}
		const label = j?.state === "failed" && j.kind === "install" ? "Retry" : "Install";
		const w = opts.w ?? 84;
		return this.pill(g, id, label, right - w, y, "primary", () => this.enqueue("install", a.p, a.n), { ...opts, w });
	}

	private drawSide(g: Ctx, H: number, t: number): void {
		g.fillStyle = C.dark ? "#111219" : "#f1f1f3";
		g.fillRect(0, 0, SIDE, H);
		g.fillStyle = C.line;
		g.fillRect(SIDE - 1, 0, 1, H);
		let y = 16;
		const item = (id: string, label: string, gl: Glyph | null, active: boolean, act: () => void, badge?: string) => {
			const on = this.hover === id;
			if (active || on) {
				g.fillStyle = active ? C.press : C.hover;
				g.beginPath();
				g.roundRect(10, y, SIDE - 20, 36, 9);
				g.fill();
			}
			let x = 22;
			if (gl) { g.strokeStyle = g.fillStyle = active ? C.text : C.muted; glyph(g, gl, x, y + 9, 18); x += 30; }
			g.font = font(13.5, active ? 600 : 450);
			g.fillStyle = active ? C.text : C.muted;
			g.fillText(label, x, y + 18.5);
			if (badge) {
				g.font = font(11.5, 650);
				const bw = Math.max(20, g.measureText(badge).width + 12);
				g.fillStyle = C.text;
				g.beginPath();
				g.roundRect(SIDE - 22 - bw, y + 8, bw, 20, 10);
				g.fill();
				g.fillStyle = C.bg;
				g.textAlign = "center";
				g.fillText(badge, SIDE - 22 - bw / 2, y + 18.5);
				g.textAlign = "left";
			}
			this.hits.push({ id, x: 10, y, w: SIDE - 20, h: 36, act });
			y += 40;
		};
		const p = this.page;
		const ofPage = p.kind === "app" ? p.back : p;
		item("nav:home", "Discover", "apps", ofPage.kind === "home", () => { this.query = ""; this.go({ kind: "home" }); });
		item("nav:installed", "Installed", "folder", ofPage.kind === "installed", () => { this.query = ""; this.go({ kind: "installed" }); });
		const n = this.updates?.length ?? 0;
		item("nav:updates", "Updates", "restart", ofPage.kind === "updates", () => { this.query = ""; this.go({ kind: "updates" }); }, n ? String(n) : undefined);
		y += 14;
		g.font = font(11.5, 600);
		g.fillStyle = C.faint;
		g.fillText("CATEGORIES", 22, y);
		y += 14;
		for (const c of CATS) item(`nav:cat:${c}`, c, CAT_GLYPH[c]!, ofPage.kind === "cat" && ofPage.name === c, () => { this.query = ""; this.go({ kind: "cat", name: c }); });

		// What apt is doing, from any page.
		const j = this.jobs.find((x) => x.state === "running") ?? this.jobs.find((x) => x.state === "queued");
		if (j && H - 76 > y) {
			const by = H - 76;
			g.fillStyle = C.surface2;
			g.beginPath();
			g.roundRect(10, by, SIDE - 20, 64, 10);
			g.fill();
			g.strokeStyle = C.line;
			g.lineWidth = 1;
			g.stroke();
			g.font = font(12.5, 600);
			g.fillStyle = C.text;
			g.fillText(fit(g, j.kind === "check" ? "Checking for updates" : j.kind === "upgrade" ? "Updating the system" : j.name, SIDE - 70), 22, by + 20);
			const queued = this.jobs.filter((x) => x.state === "queued").length - (j.state === "queued" ? 1 : 0);
			g.font = font(11.5);
			g.fillStyle = C.muted;
			g.fillText(fit(g, `${j.status}${j.progress > 0 ? ` · ${Math.round(j.progress * 100)}%` : ""}${queued ? ` · ${queued} more` : ""}`, SIDE - 70), 22, by + 38);
			this.spinner(g, SIDE - 32, by + 22, 7, t);
			g.fillStyle = C.raised;
			g.beginPath();
			g.roundRect(22, by + 50, SIDE - 44, 4, 2);
			g.fill();
			g.fillStyle = C.text;
			g.beginPath();
			g.roundRect(22, by + 50, Math.max(4, (SIDE - 44) * j.progress), 4, 2);
			g.fill();
		}
	}

	private drawHead(g: Ctx, x: number, w: number): void {
		const p = this.page;
		const cy = HEAD / 2 + 2;
		if (p.kind === "app") {
			const on = this.hover === "back";
			g.font = font(13.5, 550);
			const bw = g.measureText("Back").width + 44;
			if (on) { g.fillStyle = C.hover; g.beginPath(); g.roundRect(x - 10, cy - 17, bw, 34, 9); g.fill(); }
			g.save();
			g.translate(x + 12, cy);
			g.rotate(Math.PI);
			g.strokeStyle = C.text;
			glyph(g, "chevron", -8, -8, 16);
			g.restore();
			g.fillStyle = C.text;
			g.fillText("Back", x + 24, cy + 0.5);
			this.hits.push({ id: "back", x: x - 10, y: cy - 17, w: bw, h: 34, act: () => this.back() });
		} else {
			const title = p.kind === "home" ? "Discover" : p.kind === "cat" ? p.name : p.kind === "installed" ? "Installed" : p.kind === "updates" ? "Updates" : "Search";
			g.font = font(20, 650);
			g.fillStyle = C.text;
			g.fillText(title, x, cy);
		}
		// The search field: typing anywhere goes into it.
		const sw = Math.min(300, w * 0.42), sx = x + w - sw, sh = 38, sy = cy - sh / 2;
		const active = !!this.query;
		g.fillStyle = active ? C.surface2 : C.dark ? "#111219" : "#f1f1f3";
		g.beginPath();
		g.roundRect(sx, sy, sw, sh, 10);
		g.fill();
		g.strokeStyle = active ? "rgba(233, 233, 241, 0.32)" : C.line2;
		g.lineWidth = 1;
		g.stroke();
		g.strokeStyle = C.muted;
		glyph(g, "search", sx + 12, sy + 10, 18);
		g.font = font(13.5);
		if (this.query) {
			g.fillStyle = C.text;
			const shown = fit(g, this.query, sw - 64);
			g.fillText(shown, sx + 40, sy + sh / 2 + 0.5);
			const cx = sx + 40 + g.measureText(shown).width + 2;
			g.fillRect(cx, sy + 11, 1.5, sh - 22);
			const on = this.hover === "clear";
			g.strokeStyle = on ? C.text : C.muted;
			glyph(g, "close", sx + sw - 30, sy + 10, 18);
			this.hits.push({ id: "clear", x: sx + sw - 36, y: sy, w: 36, h: sh, act: () => this.setQuery("") });
		} else {
			g.fillStyle = C.faint;
			g.fillText(this.cat ? `Search ${this.cat.apps.length.toLocaleString()} apps` : "Search apps", sx + 40, sy + sh / 2 + 0.5);
		}
		this.hits.push({ id: "search", x: sx, y: sy, w: sw - (this.query ? 36 : 0), h: sh, cursor: "text" });
	}

	private drawNotice(g: Ctx, text: string): void {
		g.font = font(13);
		const w = Math.min(this.W - SIDE - 48, g.measureText(text).width + 36);
		const x = SIDE + (this.W - SIDE - w) / 2, y = this.H - 58;
		g.save();
		g.shadowColor = "rgba(0, 0, 0, 0.45)";
		g.shadowBlur = 20;
		g.shadowOffsetY = 4;
		g.fillStyle = C.raised;
		g.beginPath();
		g.roundRect(x, y, w, 40, 10);
		g.fill();
		g.restore();
		g.strokeStyle = C.line2;
		g.lineWidth = 1;
		g.stroke();
		g.fillStyle = C.text;
		g.fillText(fit(g, text, w - 36), x + 18, y + 20.5);
	}

	/** Draws the page in page coordinates; returns its height. */
	private drawPage(g: Ctx, x: number, w: number, t: number): number {
		if (!this.cat) {
			if (this.loadError) return this.empty(g, x, w, "The Store can't open right now", this.loadError);
			this.spinner(g, x + w / 2, 160, 14, t);
			g.font = font(13.5);
			g.fillStyle = C.muted;
			g.textAlign = "center";
			g.fillText("Loading the catalog…", x + w / 2, 200);
			g.textAlign = "left";
			return 240;
		}
		const p = this.page;
		switch (p.kind) {
			case "home": return this.drawHome(g, x, w);
			case "cat": return this.grid(g, this.byCat.get(p.name) ?? [], x, 8, w);
			case "search": {
				const found = this.search(this.query);
				if (!found.length) return this.empty(g, x, w, `Nothing matches “${this.query}”`, "Try a shorter word, or what the app does (“paint”, “music”, “chess”).");
				return this.grid(g, found, x, 8, w);
			}
			case "installed": {
				if (!this.installed) { this.spinner(g, x + w / 2, 120, 12, t); return 200; }
				const mine = this.cat.apps.filter((a) => this.installed!.has(a.p) || this.jobFor(a.p)?.kind === "install");
				if (!mine.length) return this.empty(g, x, w, "No apps from the Store yet", "Apps you install show up here.");
				g.font = font(13);
				g.fillStyle = C.muted;
				g.fillText(`${mine.length} app${mine.length === 1 ? "" : "s"} on this machine`, x, 18);
				return this.grid(g, mine, x, 40, w);
			}
			case "updates": return this.drawUpdates(g, x, w, t);
			case "app": return this.drawApp(g, x, w, this.byId.get(p.id));
		}
	}

	private empty(g: Ctx, x: number, w: number, title: string, sub: string): number {
		g.textAlign = "center";
		g.font = font(16, 600);
		g.fillStyle = C.text;
		g.fillText(title, x + w / 2, 130);
		g.font = font(13.5);
		g.fillStyle = C.muted;
		g.fillText(fit(g, sub, w - 40), x + w / 2, 158);
		g.textAlign = "left";
		return 200;
	}

	private grid(g: Ctx, items: Item[], x: number, y: number, w: number): number {
		const cols = Math.max(1, Math.floor((w + GAP) / (CARD_MIN + GAP)));
		const cw = (w - GAP * (cols - 1)) / cols;
		items.forEach((a, i) => this.card(g, a, x + (i % cols) * (cw + GAP), y + Math.floor(i / cols) * (CARD_H + GAP), cw));
		return y + Math.ceil(items.length / cols) * (CARD_H + GAP) - GAP;
	}

	private card(g: Ctx, a: Item, x: number, y: number, w: number): void {
		if (!this.visible(y, CARD_H)) return;
		const id = `app:${a.id}`;
		const on = this.hover === id || this.hover === `act:${a.id}`;
		g.fillStyle = on ? (C.dark ? "#20212c" : "#ececef") : C.surface2;
		g.beginPath();
		g.roundRect(x, y, w, CARD_H, 12);
		g.fill();
		g.strokeStyle = on ? C.line2 : C.line;
		g.lineWidth = 1;
		g.stroke();
		this.hit(id, x, y, w, CARD_H, () => this.go({ kind: "app", id: a.id, back: this.page }));
		this.icon(g, a, x + 16, y + (CARD_H - 48) / 2, 48);
		const bw = this.action(g, a, x + w - 16, y + CARD_H / 2);
		const tw = w - 78 - bw - 28;
		g.font = font(14, 600);
		g.fillStyle = C.text;
		g.fillText(fit(g, a.n, tw), x + 78, y + CARD_H / 2 - 10);
		g.font = font(12.5);
		g.fillStyle = C.muted;
		g.fillText(fit(g, a.s, tw), x + 78, y + CARD_H / 2 + 11);
	}

	private drawHome(g: Ctx, x: number, w: number): number {
		const cat = this.cat!;
		let y = 8;
		// The banner: a few of the popular apps, and what the Store is.
		const bh = 148;
		if (this.visible(y, bh)) {
			const grad = g.createLinearGradient(x, y, x + w, y + bh);
			grad.addColorStop(0, C.dark ? "#1f2030" : "#eef0fb");
			grad.addColorStop(1, C.dark ? "#15161e" : "#f8f8fa");
			g.fillStyle = grad;
			g.beginPath();
			g.roundRect(x, y, w, bh, 16);
			g.fill();
			g.strokeStyle = C.line2;
			g.lineWidth = 1;
			g.stroke();
			g.font = font(22, 700);
			g.fillStyle = C.text;
			g.fillText("Apps for VeilOS", x + 28, y + 48);
			g.font = font(13.5);
			g.fillStyle = C.muted;
			const iconsW = w >= 900 ? 5 * 78 : w >= 700 ? 3 * 78 : 0;
			g.fillText(fit(g, `${cat.apps.length.toLocaleString()} free apps from Debian. They install onto this machine's saved disk.`, w - 56 - iconsW), x + 28, y + 78);
			const first = this.byId.get(cat.popular[0] ?? "");
			if (first) this.pill(g, "hero", `Get ${first.n}`, x + 28, y + 98, "secondary", () => this.go({ kind: "app", id: first.id, back: this.page }));
			const show = cat.popular.slice(0, iconsW / 78).map((id) => this.byId.get(id));
			const s = 64;
			show.forEach((a, i) => {
				const ix = x + w - 28 - (show.length - i) * (s + 14) + 14;
				const iy = y + (bh - s) / 2 + (i % 2 ? 10 : -10);
				this.icon(g, a, ix, iy, s);
			});
		}
		y += bh + 30;
		g.font = font(16, 650);
		g.fillStyle = C.text;
		g.fillText("Popular", x, y);
		y += 22;
		y = this.grid(g, cat.popular.map((id) => this.byId.get(id)!).filter(Boolean), x, y, w);
		y += 36;
		if (cat.dev?.length) {
			g.font = font(16, 650);
			g.fillStyle = C.text;
			g.fillText("For developers", x, y);
			y += 22;
			y = this.grid(g, cat.dev.map((id) => this.byId.get(id)!).filter(Boolean), x, y, w);
			y += 36;
		}
		g.font = font(16, 650);
		g.fillStyle = C.text;
		g.fillText("Categories", x, y);
		y += 22;
		const cols = Math.max(2, Math.min(4, Math.floor((w + GAP) / (220 + GAP))));
		const cw = (w - GAP * (cols - 1)) / cols, ch = 78;
		CATS.forEach((c, i) => {
			const cx = x + (i % cols) * (cw + GAP), cy = y + Math.floor(i / cols) * (ch + GAP);
			if (!this.visible(cy, ch)) return;
			const id = `tile:${c}`;
			const on = this.hover === id;
			g.fillStyle = on ? (C.dark ? "#20212c" : "#ececef") : C.surface2;
			g.beginPath();
			g.roundRect(cx, cy, cw, ch, 12);
			g.fill();
			g.strokeStyle = on ? C.line2 : C.line;
			g.lineWidth = 1;
			g.stroke();
			g.font = font(14.5, 600);
			g.fillStyle = C.text;
			g.fillText(c, cx + 18, cy + 30);
			g.font = font(12.5);
			g.fillStyle = C.muted;
			g.fillText(`${(this.byCat.get(c)?.length ?? 0).toLocaleString()} apps`, cx + 18, cy + 52);
			const icons = (this.byCat.get(c) ?? []).slice(0, 3);
			icons.forEach((a, k) => this.icon(g, a, cx + cw - 18 - (icons.length - k) * 30 + 2, cy + (ch - 32) / 2, 32));
			this.hit(id, cx, cy, cw, ch, () => this.go({ kind: "cat", name: c }));
		});
		return y + Math.ceil(CATS.length / cols) * (ch + GAP);
	}

	private drawUpdates(g: Ctx, x: number, w: number, t: number): number {
		let y = 8;
		const job = this.jobs.find((j) => j.kind === "check" || j.kind === "upgrade");
		const busy = job && job.state !== "failed";
		const n = this.updates?.length ?? 0;
		const ph = 108;
		g.fillStyle = C.surface2;
		g.beginPath();
		g.roundRect(x, y, w, ph, 14);
		g.fill();
		g.strokeStyle = C.line;
		g.lineWidth = 1;
		g.stroke();
		const title = busy ? (job!.kind === "check" ? "Checking for updates…" : "Updating…")
			: !this.checked ? "Not checked yet" : n ? `${n} update${n === 1 ? "" : "s"} available` : "VeilOS is up to date";
		const sub = busy ? `${job!.status}${job!.progress > 0 ? ` · ${Math.round(job!.progress * 100)}%` : ""}`
			: job?.state === "failed" ? `The last try failed: ${job.error}`
			: this.checked ? `Last checked ${ago(this.checked)}. The Store checks once a day while it's open.` : "Updates come from Debian. The Store checks once a day while it's open.";
		if (busy) this.spinner(g, x + 40, y + ph / 2, 12, t);
		else {
			g.strokeStyle = C.text;
			glyph(g, n ? "restart" : "apps", x + 28, y + ph / 2 - 12, 24);
		}
		g.font = font(17, 650);
		g.fillStyle = C.text;
		g.fillText(title, x + 72, y + ph / 2 - 12);
		g.font = font(13);
		g.fillStyle = job?.state === "failed" && !busy ? (C.dark ? "#ff9a9d" : "#c4373c") : C.muted;
		g.fillText(fit(g, sub, w - 72 - 300), x + 72, y + ph / 2 + 13);
		if (busy) {
			const bw = Math.min(260, w * 0.3);
			g.fillStyle = C.raised;
			g.beginPath();
			g.roundRect(x + w - 24 - bw, y + ph / 2 - 3, bw, 6, 3);
			g.fill();
			g.fillStyle = C.text;
			g.beginPath();
			g.roundRect(x + w - 24 - bw, y + ph / 2 - 3, Math.max(6, bw * job!.progress), 6, 3);
			g.fill();
		} else {
			let bx = x + w - 24;
			if (n) {
				g.font = font(13, 600);
				const uw = g.measureText("Update all").width + 36;
				bx -= uw;
				this.pill(g, "upgrade", "Update all", bx, y + ph / 2 - 17, "primary", () => this.enqueue("upgrade", "", "System"), { w: uw, h: 34 });
				bx -= 10;
			}
			g.font = font(13, 600);
			const cw = g.measureText("Check now").width + 36;
			this.pill(g, "check", "Check now", bx - cw, y + ph / 2 - 17, "secondary", () => this.enqueue("check", "", "Updates"), { w: cw, h: 34 });
		}
		y += ph + 26;
		if (n && this.updates) {
			g.font = font(15, 650);
			g.fillStyle = C.text;
			g.fillText("Packages", x, y);
			y += 18;
			const rh = 46;
			const byPkg = new Map(this.cat?.apps.map((a) => [a.p, a]) ?? []);
			this.updates.forEach((u, i) => {
				const ry = y + i * rh;
				if (!this.visible(ry, rh)) return;
				if (i) { g.fillStyle = C.line; g.fillRect(x, ry, w, 1); }
				const a = byPkg.get(u.pkg);
				this.icon(g, a, x + 4, ry + 9, 28);
				g.font = font(13.5, 600);
				g.fillStyle = C.text;
				g.fillText(fit(g, a ? `${a.n}` : u.pkg, w * 0.45), x + 46, ry + rh / 2 + 0.5);
				g.font = font(12.5);
				g.fillStyle = C.muted;
				g.textAlign = "right";
				g.fillText(fit(g, `${u.from}  →  ${u.to}`, w * 0.48), x + w - 4, ry + rh / 2 + 0.5);
				g.textAlign = "left";
			});
			y += this.updates.length * rh;
		}
		y += 20;
		g.font = font(12.5);
		g.fillStyle = C.faint;
		g.fillText(fit(g, "VeilOS itself (its system image) updates with Veil: there's nothing to do here for that.", w), x, y);
		return y + 20;
	}

	private drawApp(g: Ctx, x: number, w: number, a: Item | undefined): number {
		if (!a) return this.empty(g, x, w, "This app isn't in the catalog", "");
		let y = 12;
		this.icon(g, a, x, y, 104);
		const tx = x + 132;
		g.font = font(26, 700);
		g.fillStyle = C.text;
		g.fillText(fit(g, a.n, w - 132), tx, y + 26);
		g.font = font(14);
		g.fillStyle = C.muted;
		g.fillText(fit(g, a.s, w - 132), tx, y + 56);
		const by = y + 88;
		const mw = this.action(g, a, tx + 120, by, true);
		const j = this.jobFor(a.p);
		if (this.installed?.has(a.p) && !(j && j.state !== "failed")) {
			this.pill(g, `rm:${a.id}`, "Remove", tx + mw + 10, by - 18, "danger", () => this.enqueue("remove", a.p, a.n), { h: 36, w: 104 });
		}
		y += 140;
		if (j?.state === "failed") {
			g.fillStyle = "rgba(229, 72, 77, 0.08)";
			g.beginPath();
			g.roundRect(x, y, w, 44, 10);
			g.fill();
			g.strokeStyle = "rgba(229, 72, 77, 0.3)";
			g.lineWidth = 1;
			g.stroke();
			g.font = font(13);
			g.fillStyle = C.dark ? "#ffb3b5" : "#c4373c";
			g.fillText(fit(g, `Couldn't ${j.kind}: ${j.error ?? ""}`, w - 36), x + 18, y + 22.5);
			y += 62;
		}
		// The facts, in a row of small panels.
		const facts: [string, string][] = [["Category", a.c], ["Package", a.p], ["Package size", size(a.z)], ["Source", "Debian 13"]];
		const fw = (w - GAP * (facts.length - 1)) / facts.length;
		facts.forEach(([k, v], i) => {
			const fx = x + i * (fw + GAP);
			g.fillStyle = C.surface2;
			g.beginPath();
			g.roundRect(fx, y, fw, 62, 12);
			g.fill();
			g.strokeStyle = C.line;
			g.stroke();
			g.font = font(12);
			g.fillStyle = C.faint;
			g.fillText(k, fx + 16, y + 22);
			g.font = font(14, 600);
			g.fillStyle = C.text;
			g.fillText(fit(g, v, fw - 32), fx + 16, y + 43);
		});
		y += 62 + 32;
		g.font = font(16, 650);
		g.fillStyle = C.text;
		g.fillText("About", x, y);
		y += 28;
		g.font = font(14);
		const tw = Math.min(w, 760);
		for (const para of (a.d || a.s).split("\n\n")) {
			for (const line of wrap(g, para, tw)) {
				if (this.visible(y - 12, 24)) {
					g.fillStyle = line.startsWith("• ") ? C.text : C.dark ? "#c9cad6" : "#3f3f46";
					g.fillText(line, x, y);
				}
				y += 22;
			}
			y += 12;
		}
		return y;
	}
}

class AptError extends Error {
	output: string;
	constructor(message: string, output: string) {
		super(message);
		this.output = output;
	}
}

/** The Store's icon (VeilOS's own, as in the taskbar), for its window's frame. */
export function storeIcon(px: number): Promise<ImageBitmap> {
	return veilIconBitmap(STORE_APP, true, px);
}
