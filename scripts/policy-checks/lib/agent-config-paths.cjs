// agent-config-paths.cjs — one way to locate a file under scripts/agent-config/.
//
// Ten registry/config files are read from code, each located by a hand-written
// `path.join(<some root>, 'scripts/agent-config/<name>.yaml')` in 1-3 places. Individually harmless;
// collectively it is the same shape that made the 2026-09-16 rename dangerous — a filename is only
// renameable if exactly one place spells it.
//
// LEGACY ALIASES are the point, not an extra. When `test-tier-registry.yaml` became
// `test-pipeline-registry.yaml`, the fallback had to be hand-written into the one loader that knew
// about it; here any file can be renamed and its old name recorded in one table, so hooks INSTALLED
// under ~/.claude (which can be older than the checkout they read) keep resolving.
//
// plan-exempt — plans/260916-0300-unify-scattered-config-and-hardcoded-constants Phase 5.
// living-docs-exempt — shared lib.
const fs = require('fs');
const path = require('path');

const DIR = 'scripts/agent-config';

/** current basename -> previous basenames, newest first. */
const LEGACY_NAMES = {
  'test-pipeline-registry.yaml': ['test-tier-registry.yaml'],
};

/** Absolute path to a file under scripts/agent-config/, honouring recorded renames.
 *  Returns the CURRENT name's path when neither exists, so a caller's own "missing file" branch
 *  reports the name people should be looking for. */
function agentConfigFile(basename, { mgRoot } = {}) {
  const root = mgRoot || require('./mg-root.cjs').resolveMgRoot();
  const current = path.join(root, DIR, basename);
  if (fs.existsSync(current)) return current;
  for (const legacy of LEGACY_NAMES[basename] || []) {
    const p = path.join(root, DIR, legacy);
    if (fs.existsSync(p)) return p;
  }
  return current;
}

module.exports = { DIR, LEGACY_NAMES, agentConfigFile };
