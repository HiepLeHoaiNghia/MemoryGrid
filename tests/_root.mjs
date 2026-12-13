// tests/_root.mjs — the root of the checkout this test file lives in.
//
// Suites used to build their paths from `join(homedir(), 'MemoryGrid', ...)`. That is the MAIN checkout,
// so run from a git worktree they exercised the main checkout's code, not the branch under test: with
// scripts/mg-cli/mg.mjs of the worktree deliberately broken they all stayed green (2026-10-07). Anchoring
// on this file's own location makes a suite test whichever checkout it was run from, main or worktree.
// Not a test itself (no `.test.` in the name), so the `*.test.mjs` globs do not pick it up.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
