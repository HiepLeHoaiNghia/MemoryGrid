// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3): whether a module is the one node was started on.
// living-docs-exempt — module of scripts/memory-core; main-module.test.mjs covers it.
//
// The old check was `import.meta.url === \`file://${process.argv[1]}\``. A URL percent-encodes a space and a non-ASCII letter, and Node resolves a symlink in the script path, so a
// checkout under "/Users/Jane Doe/", "/Users/José/" or behind a symlink started its script and the script then did nothing: no error, no answer. Found 2026-12-02 on /tmp,
// a symlink to /private/tmp on macOS.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const isMainModule = (metaUrl, argv1) => {
  try {
    return fs.realpathSync(argv1) === fileURLToPath(metaUrl);
  } catch {
    return false;
  }
};
