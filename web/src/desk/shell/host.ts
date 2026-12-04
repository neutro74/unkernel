// SPDX-License-Identifier: MIT
// Copyright (C) 2026 neutro74
// Veil's own look, when Veil opened this machine (its theme and accent came
// in the page's hash): the shell follows it unless Settings says otherwise.
import type { Mode } from "./theme.ts";

export const hostTheme: { mode: Mode | null; accent: string | null } = { mode: null, accent: null };
