// mg-root.cjs — the ONE answer to "where is the MemoryGrid checkout".
//
// Measured 2026-09-16 before this file existed: EIGHT spellings across 23 files, and — the part
// that actually broke things — THIRTEEN of them ignored `POLICY_MG_ROOT` entirely. Setting that
// variable moved some checks and silently left the rest pointing at `~/MemoryGrid`, which is the
// worst possible shape for an override: it appears to work.
//
// Two more private override names had grown alongside it (`OUTWARD_ACTION_GATE_MG_ROOT`,
// `BRANCH_PROTECTION_MG_ROOT`), each honoured by exactly one file. They are kept as aliases rather
// than deleted — an installed hook on some machine may still be reading them — but they are no
// longer the only way to move those two.
//
// RESOLUTION ORDER, and why self-relative outranks the homedir default:
//   1. an explicit env override (canonical name first, then the legacy aliases)
//   2. THIS FILE'S OWN LOCATION — it lives at <MG>/scripts/policy-checks/lib/, so walking up three
//      levels IS the checkout that shipped it. This is strictly more correct than `~/MemoryGrid`:
//      a script run out of a second clone or a worktree previously resolved to the HOME checkout
//      and read a stranger's registries and policies.
//   3. `~/MemoryGrid`, for the case where this file has been copied out of the tree entirely.
//
// Deliberately keyed on the LIB's location, never the caller's: hooks installed under
// ~/.claude/hooks/ require this file by absolute path into MemoryGrid, so their own __dirname is
// useless here while this one stays right.
//
// plan-exempt — plans/260916-0300-unify-scattered-config-and-hardcoded-constants Phase 2: this file
// IS the plan's artifact.
// living-docs-exempt — shared lib; behaviour documented in docs/features/governance/.
const fs = require('fs');
const os = require('os');
const path = require('path');

/** Canonical first. The rest are legacy per-hook names kept working on purpose. */
const ENV_KEYS = [
  'POLICY_MG_ROOT',
  'OUTWARD_ACTION_GATE_MG_ROOT',
  'BRANCH_PROTECTION_MG_ROOT',
  'MG_INSTALL_ROOT_OVERRIDE',
  // Found during the migration, honoured by exactly ONE file (review-required-direct-commit-check)
  // and set by nothing in this repo. Kept as an alias rather than dropped: an environment somewhere
  // may rely on it, and the cost of keeping it is one array entry.
  'MG_ROOT',
];

/** A directory is a MemoryGrid checkout if it carries the tree every caller here needs. Checking a
 *  marker rather than trusting the path keeps step 2 from returning a plausible-looking wrong
 *  answer when this file is vendored somewhere unexpected. */
function looksLikeMgCheckout(dir) {
  return fs.existsSync(path.join(dir, 'scripts', 'agent-config'));
}

function resolveMgRoot() {
  for (const key of ENV_KEYS) {
    const v = process.env[key];
    if (v) return v;
  }
  const selfRelative = path.resolve(__dirname, '..', '..', '..');
  if (looksLikeMgCheckout(selfRelative)) return selfRelative;
  return path.join(os.homedir(), 'MemoryGrid');
}

module.exports = { ENV_KEYS, looksLikeMgCheckout, resolveMgRoot };
