# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 neutro74
# Sourced by distro/debian/build.sh for the Veil image.

image=veil
flavor_host=veil
flavor_shell=/usr/bin/fish
# What a computer should come with. An image is read on demand, so a program
# nobody opens is never downloaded; this list costs build time and hosting,
# not anyone's boot.
#   the shell: fish (Veil's setup), fastfetch, editors for beginners
#   a browser: Chromium (its window opens in about 12 s here, Firefox's in
#     about a minute), with Mesa's EGL and GLES for the GPU and libva for
#     video, which it loads but does not depend on
#   desktop apps: files, text, pictures, PDFs, video and music, a calculator,
#     archives, documents and spreadsheets, drawing, screenshots, a task
#     manager, and the pieces that make them behave (thumbnails, trash,
#     opening links, the usual home folders), plus fonts with emoji
#   building things: C and C++ (GCC and Clang), make, CMake, Meson, Ninja,
#     autotools, gdb, Valgrind, strace, git with LFS and GitHub's CLI,
#     Python with pip, venv and headers, Rust, Go, Java, Ruby, PHP, Lua
#     (Node is from nodejs.org, below), Neovim and Geany, ShellCheck
#   everyday tools: search, JSON, SQLite and PostgreSQL clients, archives,
#     ssh, rsync, downloads, HTTPie, ping and friends, manual pages, ffmpeg
#     and ImageMagick
flavor_packages="fish fastfetch nano micro neovim foot wl-clipboard
	chromium libegl1 libegl-mesa0 libgles2 libva2 libva-drm2
	thunar tumbler gvfs xdg-utils xdg-user-dirs mousepad ristretto evince mpv galculator xarchiver
	abiword gnumeric drawing grim slurp xfce4-taskmanager
	fonts-liberation fonts-dejavu-core fonts-noto-color-emoji
	build-essential clang clangd cmake meson ninja-build autoconf automake libtool pkg-config gdb valgrind strace ltrace
	git git-lfs gh python3 python3-pip python3-venv python3-dev python-is-python3
	cargo golang-go default-jdk-headless ruby php-cli lua5.4 geany shellcheck
	ripgrep fd-find bat tree jq sqlite3 postgresql-client zip p7zip-full rsync openssh-client bind9-dnsutils netcat-openbsd
	iputils-ping traceroute whois lsof psmisc bc dos2unix file httpie man-db manpages manpages-dev
	ffmpeg imagemagick btop ncdu tealdeer yt-dlp"
flavor_packages=$(echo $flavor_packages)
flavor_install_timeout=7200
# The warm set (guest/lib/image.sh) beyond apt's: what opening the terminal,
# files and the editor reads (their libraries, fish, fonts), fetched in one
# go after boot instead of a request per file. Not Chromium (hundreds of MiB).
flavor_warm_script='fish -i -c exit </dev/null >/dev/null 2>&1; fastfetch >/dev/null 2>&1; fc-list >/dev/null;
	for f in $(fc-match -f "%{file}\n" monospace; fc-match -f "%{file}\n" sans-serif; fc-match -f "%{file}\n" emoji); do cat "$f" >/dev/null; done;
	foot --version >/dev/null; thunar --version >/dev/null 2>&1; mousepad --version >/dev/null 2>&1; micro -version >/dev/null; nano --version >/dev/null'
flavor_warm_exclude='usr/lib/chromium/*'

# Node from nodejs.org (Debian's is 20, past its end of life), in /usr/local.
NODE_VERSION=v24.23.0
NODE_SHA256=2887a787e600588c0bac69748f8544b5627aff1e6957634225e6f59940297d7b
flavor_stage() {
	local t="$dl/node-$NODE_VERSION-linux-arm64.tar.xz" x="$distro_out/veil-node"
	fetch_verified "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-arm64.tar.xz" "$t" "$NODE_SHA256"
	rm -rf "$x" && mkdir -p "$x"
	tar -xJf "$t" -C "$x" --strip-components=1 --no-same-owner
	cp -a "$x/bin" "$x/include" "$x/lib" "$x/share" "$stage/usr/local/"
	mkdir -p "$stage/usr/local/share/doc/node"
	cp "$x/LICENSE" "$stage/usr/local/share/doc/node/"
	rm -rf "$x"
}

# VeilOS: Debian underneath (ID_LIKE and the codename keep apt, scripts that
# ask "is this Debian?" and lsb_release working), Veil's name on top.
flavor_finish() {
	local deb
	deb=$(. "$stage/usr/lib/os-release" && echo "$DEBIAN_VERSION_FULL")
	rm -f "$stage/etc/os-release"
	cat > "$stage/usr/lib/os-release" <<-OS
	PRETTY_NAME="VeilOS"
	NAME="VeilOS"
	VERSION_ID="1.0"
	VERSION="1.0 (Debian $deb)"
	VERSION_CODENAME=trixie
	DEBIAN_VERSION_FULL=$deb
	ID=veilos
	ID_LIKE=debian
	LOGO=veilos
	OS
	ln -s ../usr/lib/os-release "$stage/etc/os-release"
	printf 'VeilOS \\n \\l\n\n' > "$stage/etc/issue"
	printf 'VeilOS\n' > "$stage/etc/issue.net"
	# man-db rebuilds its index after every apt install, which takes long
	# emulated; man still finds every page without it.
	rm -f "$stage/var/lib/man-db/auto-update"
}
