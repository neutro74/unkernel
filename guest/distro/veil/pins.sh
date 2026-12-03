# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 neutro74
# The Veil image is Debian's, pinned the same (distro/debian/pins.sh).

. "$(dirname "${BASH_SOURCE[0]}")/../debian/pins.sh"
VEIL_VERSION=$DEBIAN_VERSION
VEIL_URL=$DEBIAN_URL
VEIL_SHA256=$DEBIAN_SHA256
VEIL_TARBALL_NAME=$DEBIAN_TARBALL_NAME
