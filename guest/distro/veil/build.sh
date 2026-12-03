#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 neutro74
# The Veil image: Debian (distro/debian/build.sh) with fish as the login shell,
# set up for beginners, fastfetch with Veil's ghost, and dark themes for
# desktop apps. What it adds is in flavor.sh and rootfs/.

set -euo pipefail
export KW_DEBIAN_FLAVOR="$(cd "$(dirname "$0")" && pwd)"
exec "$KW_DEBIAN_FLAVOR/../debian/build.sh" "$@"
