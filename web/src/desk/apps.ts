// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// The guest's installed apps, from their .desktop files, for the start
// menu and the taskbar: names, categories, how to start them, and their
// icons (read from the icon themes as SVG or PNG and decoded here).
import type { KernelHandle } from "../sdk.ts";

export interface App {
	id: string;
	name: string;
	generic: string;
	comment: string;
	exec: string;
	icon: string;
	terminal: boolean;
	categories: string[];
	wmClass: string;
	keywords: string;
}

/** The desktop's user: the image's account, whatever it is named (renameUser). */
export const UID = 1000;

const RESERVED = new Set(["root", "daemon", "bin", "sys", "sync", "games", "man", "lp", "mail", "news", "uucp", "proxy", "www-data", "backup", "list", "irc", "nobody", "messagebus", "sudo", "admin", "staff", "users", "adm", "tty", "disk", "kmem", "dialout", "audio", "video", "plugdev", "netdev", "input", "render", "shadow", "utmp", "operator", "src", "_apt"]);

/** A Veil username as a Linux account name: lowercase letters, digits, - and _, starting with a letter, at most 32. */
export function linuxName(name: string): string {
	let n = name.toLowerCase().replace(/[^a-z0-9_-]+/g, "").slice(0, 32);
	if (!n) return "";
	if (!/^[a-z_]/.test(n)) n = ("u" + n).slice(0, 32);
	if (RESERVED.has(n) || n.startsWith("systemd")) n = (n + "1").slice(0, 32);
	return n;
}

// Done in the account files themselves: usermod refuses while the account has processes (the
// Wayland relay, the login shell), and the uid stays, so they carry on.
const RENAME_SH = `set -e
new=$1 full=$2
old=$(getent passwd 1000 | cut -d: -f1)
[ -n "$old" ]
if [ "$old" != "$new" ]; then
	! getent passwd "$new" >/dev/null || { echo "$new is taken" >&2; exit 3; }
	sed -i -e "s|^$old:|$new:|" -e "s|:/home/$old:|:/home/$new:|" /etc/passwd
	for f in /etc/shadow /etc/group /etc/gshadow; do
		[ -f "$f" ] && sed -i -E -e "s/^$old:/$new:/" -e "s/([:,])$old(,|\\$)/\\1$new\\2/g" "$f"
	done
	for f in /etc/sudoers.d/*; do [ -f "$f" ] && sed -i "s/^$old\\([[:space:]]\\)/$new\\1/" "$f"; done
	[ ! -d "/home/$old" ] || [ -e "/home/$new" ] || mv "/home/$old" "/home/$new"
fi
[ -z "$full" ] || usermod -c "$full" "$new" 2>/dev/null || :`;

/** Names the desktop's account (uid 1000) `name`, its home moved with it, and sets its full name; nothing when it already is. */
export async function renameUser(vm: KernelHandle, name: string, full: string): Promise<void> {
	const r = await vm.exec("sh", ["-c", RENAME_SH, "sh", name, full], { user: 0 });
	if (r.exitCode) throw new Error(String(r.stderr).trim() || `exit ${r.exitCode}`);
}

/** Settings, the shell's sheet, as an app (in the start menu and the taskbar). */
export const SETTINGS_APP: App = { id: "veil-settings", name: "Settings", generic: "Settings", comment: "Appearance, your account, apps and more", exec: "", icon: "", terminal: false, categories: ["Settings", "System"], wmClass: "", keywords: "preferences;options;theme;wallpaper;password;time;storage;about" };

export const CATEGORIES: [string, string[]][] = [
	["Internet", ["Network", "WebBrowser", "Email", "Chat"]],
	["Development", ["Development", "IDE", "Programming"]],
	["Graphics", ["Graphics", "Photography", "Viewer"]],
	["Multimedia", ["AudioVideo", "Audio", "Video", "Player"]],
	["Office", ["Office", "TextEditor", "WordProcessor", "Spreadsheet"]],
	["Games", ["Game"]],
	["System", ["System", "Settings", "TerminalEmulator", "Monitor", "FileManager"]],
	["Utilities", ["Utility", "Accessories", "Archiving", "Calculator"]],
];

export function categoryOf(a: App): string {
	for (const [name, keys] of CATEGORIES) if (a.categories.some((c) => keys.includes(c))) return name;
	return "Utilities";
}

const LIST_SH = `for f in /usr/share/applications/*.desktop /usr/local/share/applications/*.desktop "$HOME"/.local/share/applications/*.desktop; do [ -r "$f" ] && printf '\\n@@FILE %s\\n' "$f" && cat "$f"; done`;

/** Plain names for the image's own apps, as the start menu and the taskbar show them. */
const NAMES: Record<string, string> = {
	chromium: "Chromium", thunar: "Files", foot: "Terminal", galculator: "Calculator", "org.xfce.mousepad": "Text Editor",
	"org.xfce.ristretto": "Image Viewer", mpv: "Media Player", xarchiver: "Archives", "xfce4-taskmanager": "Task Manager",
};

function parse(out: string): App[] {
	const apps = new Map<string, App>();
	for (const chunk of out.split("\n@@FILE ").slice(1)) {
		const nl = chunk.indexOf("\n");
		const path = chunk.slice(0, nl);
		const id = path.slice(path.lastIndexOf("/") + 1).replace(/\.desktop$/, "");
		const kv: Record<string, string> = {};
		let inEntry = false;
		for (const line of chunk.slice(nl + 1).split("\n")) {
			if (line.startsWith("[")) { inEntry = line.trim() === "[Desktop Entry]"; continue; }
			if (!inEntry) continue;
			const eq = line.indexOf("=");
			if (eq > 0) kv[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
		}
		if (kv.Type !== "Application" || kv.NoDisplay === "true" || kv.Hidden === "true" || !kv.Exec || !kv.Name) continue;
		if (kv.OnlyShowIn && !/(^|;)(Veil|X-Veil)(;|$)/.test(kv.OnlyShowIn)) continue;
		apps.set(id, {
			id,
			name: NAMES[id] ?? kv["Name[en_US]"] ?? kv["Name[en]"] ?? kv.Name,
			generic: kv["GenericName[en]"] ?? kv.GenericName ?? "",
			comment: kv["Comment[en]"] ?? kv.Comment ?? "",
			exec: kv.Exec.replace(/%[fFuUdDnNickvm]/g, "").replace(/%%/g, "%").trim(),
			icon: kv.Icon ?? "",
			terminal: kv.Terminal === "true",
			categories: (kv.Categories ?? "").split(";").filter(Boolean),
			wmClass: kv.StartupWMClass ?? "",
			keywords: (kv.Keywords ?? "").replace(/;/g, " "),
		});
	}
	return [...apps.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function listApps(vm: KernelHandle): Promise<App[]> {
	const r = await vm.exec("sh", ["-c", LIST_SH], { user: UID });
	return parse(String(r.stdout));
}

const ICON_SH = `t=$(ls -d /usr/share/icons/*/ 2>/dev/null | sed 's:/$::')
for n in "$@"; do
	p=
	case $n in
	/*) [ -f "$n" ] && p=$n ;;
	*) for d in /usr/share/icons/hicolor/scalable/apps /usr/share/icons/hicolor/256x256/apps /usr/share/icons/hicolor/128x128/apps /usr/share/icons/hicolor/96x96/apps /usr/share/icons/hicolor/64x64/apps /usr/share/icons/hicolor/48x48/apps $(for x in $t; do echo $x/scalable/apps $x/256x256/apps $x/48x48/apps; done) /usr/share/pixmaps; do
		for e in svg png; do [ -f "$d/$n.$e" ] && { p=$d/$n.$e; break 2; }; done
	done ;;
	esac
	[ -n "$p" ] && printf '@@ICON %s %s\\n' "$n" "\${p##*.}" && base64 -w0 "$p" && echo
done`;

/** Icon name → a decoded image, `size` px square (device px). Missing names map to null. */
export async function loadIcons(vm: KernelHandle, names: string[], size: number): Promise<Map<string, ImageBitmap | null>> {
	const out = new Map<string, ImageBitmap | null>(names.map((n) => [n, null]));
	if (!names.length) return out;
	const r = await vm.exec("sh", ["-c", ICON_SH, "sh", ...names], { user: UID });
	const lines = String(r.stdout).split("\n");
	await Promise.all(lines.map(async (line, i) => {
		if (!line.startsWith("@@ICON ")) return;
		const [, name, ext] = line.split(" ");
		const b64 = lines[i + 1];
		if (!name || !b64) return;
		try {
			const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			const blob = new Blob([bytes], { type: ext === "svg" ? "image/svg+xml" : "image/png" });
			const img = new Image();
			img.src = URL.createObjectURL(blob);
			await img.decode();
			URL.revokeObjectURL(img.src);
			out.set(name, await createImageBitmap(img, { resizeWidth: size, resizeHeight: size, resizeQuality: "high" }));
		} catch { /* an icon that does not decode stays missing */ }
	}));
	return out;
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * Starts an app in the guest's Wayland session, detached; terminal apps in foot. A terminal is a window of foot's
 * server (prestart()) where it runs, which opens in a fraction of a second, else a foot of its own.
 */
export async function launch(vm: KernelHandle, cmd: string, terminal = false): Promise<void> {
	let run = terminal ? `foot -e sh -c ${q(cmd)}` : cmd;
	const foot = /^foot(\s|$)/.exec(run);
	if (foot) run = `footclient --app-id=foot${run.slice(4)} || ${run}`;
	await vm.exec("sh", ["-lc", `${BUS}setsid -f sh -c ${q(run)} >/dev/null 2>&1 </dev/null`], { user: UID });
}

/** The session's D-Bus (prestart() starts it), for what runs in the session. */
const BUS = 'r=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}; [ -S "$r/bus" ] && export DBUS_SESSION_BUS_ADDRESS="unix:path=$r/bus"; ';

/**
 * The apps opened most, started ahead in the background at a low priority, so that their windows open quickly:
 * the session's D-Bus, foot's server (each terminal is then a footclient) and Thunar's daemon. Starting either
 * is most of the second or more an emulated CPU takes to open its first window.
 */
export async function prestart(vm: KernelHandle): Promise<void> {
	const sh = `r=\${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
[ -S "$r/bus" ] || dbus-daemon --session --fork --address="unix:path=$r/bus" >/dev/null 2>&1
${BUS}
pgrep -u "$(id -u)" -f '^foot --server' >/dev/null || setsid -f foot --server >/dev/null 2>&1 </dev/null
[ -n "$DBUS_SESSION_BUS_ADDRESS" ] && command -v thunar >/dev/null && ! pgrep -u "$(id -u)" -x thunar >/dev/null &&
	setsid -f thunar --daemon >/dev/null 2>&1 </dev/null
exit 0`;
	await vm.exec("sh", ["-lc", sh], { user: UID });
}

/** Does this app own a window with this app id (Wayland's app id is usually the .desktop file's name)? */
export function appFor(apps: App[], appId: string): App | undefined {
	if (!appId) return undefined;
	const id = appId.toLowerCase();
	return apps.find((a) => a.id.toLowerCase() === id)
		?? apps.find((a) => a.wmClass.toLowerCase() === id)
		?? apps.find((a) => a.id.toLowerCase().endsWith("." + id) || id.endsWith("." + a.id.toLowerCase()))
		?? apps.find((a) => a.exec.split(/\s+/)[0]!.split("/").pop()!.toLowerCase() === id);
}

export function search(apps: App[], query: string): App[] {
	const t = query.trim().toLowerCase();
	if (!t) return apps;
	const score = (a: App) => {
		const n = a.name.toLowerCase();
		if (n.startsWith(t)) return 0;
		if (n.split(/\s+/).some((w) => w.startsWith(t))) return 1;
		if (n.includes(t)) return 2;
		if (`${a.generic} ${a.keywords} ${a.id}`.toLowerCase().includes(t)) return 3;
		if (a.comment.toLowerCase().includes(t)) return 4;
		return 9;
	};
	return apps.map((a) => [a, score(a)] as const).filter(([, s]) => s < 9).sort((x, y) => x[1] - y[1]).map(([a]) => a);
}
