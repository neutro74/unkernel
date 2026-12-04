#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 neutro74
# The Store's catalog (web/src/desk/store.ts): Debian's AppStream listing
# (DEP-11) for trixie main arm64, cut to the desktop apps whose package is
# in the image's package lists, as one JSON file, and their 64 px icons as
# one WebP sheet (row-major, ICON px cells, ATLAS_COLS to a row). Written to
# web/src/desk/store/; downloads are kept in vendor/downloads/store/.
#
#   python3 guest/distro/veil/store-catalog.py
import gzip, html, io, json, lzma, os, re, sys, tarfile, urllib.request

import yaml
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../.."))
DL = os.path.join(ROOT, "vendor/downloads/store")
OUT = os.path.join(ROOT, "web/src/desk/store")
MIRROR = "https://deb.debian.org/debian/dists/trixie/main"
ICON, ATLAS_COLS = 64, 32

# The order of the menu's categories (apps.ts CATEGORIES): the first an app's categories match.
CATEGORIES = [
	("Internet", {"Network", "WebBrowser", "Email", "Chat"}),
	("Development", {"Development", "IDE", "Programming"}),
	("Graphics", {"Graphics", "Photography", "Viewer"}),
	("Multimedia", {"AudioVideo", "Audio", "Video", "Player"}),
	("Office", {"Office", "TextEditor", "WordProcessor", "Spreadsheet"}),
	("Games", {"Game"}),
	("System", {"System", "Settings", "TerminalEmulator", "Monitor", "FileManager"}),
	("Utilities", {"Utility", "Accessories", "Archiving", "Calculator"}),
]

# Shown first, in this order, where the catalog has them.
POPULAR = [
	"firefox-esr", "libreoffice-writer", "gimp", "vlc", "inkscape", "krita", "audacity", "thunderbird",
	"obs-studio", "kdenlive", "blender", "geany", "keepassxc", "transmission-gtk", "filezilla", "hexchat",
	"supertuxkart", "luanti", "gnome-chess", "gnome-mines", "aisleriot", "shotwell", "rhythmbox", "gnome-calculator",
	"libreoffice-calc", "libreoffice-impress", "pinta", "kolourpaint", "mgba-qt", "dosbox", "openttd", "0ad",
]
# The Store's "For developers" row, in this order, where the catalog has them.
DEV = [
	"kate", "gnome-builder", "qtcreator", "meld", "gitg", "sqlitebrowser", "wireshark", "thonny",
	"spyder", "kdevelop", "ghex", "okteta", "heaptrack-gui", "d-spy", "glade", "arduino", "godot3", "poedit",
]


def fetch(name: str) -> str:
	path = os.path.join(DL, name)
	if not os.path.exists(path):
		os.makedirs(DL, exist_ok=True)
		print(f"store: downloading {name}", file=sys.stderr)
		with urllib.request.urlopen(f"{MIRROR}/dep11/{name}", timeout=120) as r, open(path + ".part", "wb") as f:
			f.write(r.read())
		os.rename(path + ".part", path)
	return path


def packages() -> dict[str, int]:
	"""The image's arm64 packages (vendor/downloads/debian-lists, newest snapshot): name -> Installed-Size in KiB."""
	base = os.path.join(ROOT, "vendor/downloads/debian-lists")
	snap = sorted(os.listdir(base))[-1]
	out: dict[str, int] = {}
	for suite in ("trixie", "trixie-updates"):
		p = os.path.join(base, snap, "debian", suite, "main/binary-arm64/Packages.xz")
		if not os.path.exists(p):
			continue
		name = None
		for line in lzma.open(p, "rt", encoding="utf-8", errors="replace"):
			if line.startswith("Package: "):
				name = line[9:].strip()
				out.setdefault(name, 0)
			elif line.startswith("Installed-Size: ") and name:
				out[name] = int(line[16:].strip() or 0)
	return out


def text(desc: str) -> str:
	"""AppStream's description markup as plain paragraphs, list items as bullets."""
	desc = re.sub(r"\s+", " ", desc)
	desc = re.sub(r"<li>\s*", "\n• ", desc)
	desc = re.sub(r"</p>|</ul>|</ol>", "\n\n", desc)
	desc = html.unescape(re.sub(r"<[^>]+>", "", desc))
	paras = [re.sub(r"[ \t]+", " ", p).strip() for p in re.split(r"\n\s*\n", desc)]
	paras = [p.replace("\n ", "\n") for p in paras if p]
	out = ""
	for p in paras:
		if len(out) + len(p) > 1200 and out:
			break
		out += ("\n\n" if out else "") + p
	return out


def main() -> None:
	pkgs = packages()
	comps = gzip.open(fetch("Components-arm64.yml.gz"), "rt", encoding="utf-8")
	docs = yaml.load_all(comps, Loader=yaml.CLoader)
	next(docs)  # the header
	apps: dict[str, dict] = {}
	for c in docs:
		if not c or c.get("Type") != "desktop-application":
			continue
		pkg = c.get("Package")
		if not pkg or pkg not in pkgs:
			continue
		name = (c.get("Name") or {}).get("C")
		summary = (c.get("Summary") or {}).get("C", "")
		if not name:
			continue
		cats = set(c.get("Categories") or [])
		cat = next((n for n, keys in CATEGORIES if cats & keys), "Utilities")
		icon = None
		for i in (c.get("Icon") or {}).get("cached") or []:
			if i.get("width") == 64 and not i.get("scale", 1) > 1:
				icon = i["name"]
		launch = ((c.get("Launchable") or {}).get("desktop-id") or [None])[0]
		key = c.get("ID")
		if key in apps:
			continue
		apps[key] = {
			"id": key, "n": name.strip(), "s": summary.strip(), "p": pkg, "c": cat,
			"d": text((c.get("Description") or {}).get("C", "")),
			"k": " ".join((c.get("Keywords") or {}).get("C") or [])[:200],
			"l": (launch or "").removesuffix(".desktop"),
			"z": pkgs[pkg], "_icon": icon,
		}

	# Icons, from the 64 px sheet tarball, into one atlas.
	cells: list[Image.Image] = []
	with tarfile.open(fetch("icons-64x64.tar.gz")) as tar:
		members = {m.name.split("/")[-1]: m for m in tar.getmembers() if m.isfile()}
		for a in sorted(apps.values(), key=lambda a: a["n"].lower()):
			m = members.get(a.pop("_icon") or "")
			a["x"] = -1
			if not m:
				continue
			try:
				img = Image.open(io.BytesIO(tar.extractfile(m).read())).convert("RGBA").resize((ICON, ICON), Image.LANCZOS)
			except Exception:
				continue
			a["x"] = len(cells)
			cells.append(img)
	rows = (len(cells) + ATLAS_COLS - 1) // ATLAS_COLS
	atlas = Image.new("RGBA", (ATLAS_COLS * ICON, max(1, rows) * ICON), (0, 0, 0, 0))
	for i, img in enumerate(cells):
		atlas.paste(img, ((i % ATLAS_COLS) * ICON, (i // ATLAS_COLS) * ICON))

	listed = sorted(apps.values(), key=lambda a: a["n"].lower())
	def picks(order: list[str]) -> list[str]:
		"""The ids of the apps of the packages in `order`, in that order, one per package."""
		rank = {p: i for i, p in enumerate(order)}
		seen, out = set(), []
		for a in sorted((a for a in listed if a["p"] in rank), key=lambda a: rank[a["p"]]):
			if a["p"] not in seen:
				seen.add(a["p"])
				out.append(a["id"])
		return out

	top, dev = picks(POPULAR), picks(DEV)

	os.makedirs(OUT, exist_ok=True)
	atlas.save(os.path.join(OUT, "icons.webp"), "WEBP", quality=88, method=6)
	with open(os.path.join(OUT, "catalog.json"), "w") as f:
		json.dump({"icon": ICON, "cols": ATLAS_COLS, "popular": top, "dev": dev, "apps": listed}, f, ensure_ascii=False, separators=(",", ":"))
	print(f"store: {len(listed)} apps, {len(cells)} icons, {len(top)} popular", file=sys.stderr)


main()
