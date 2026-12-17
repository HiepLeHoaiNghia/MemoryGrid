// plan-exempt — plans/261218-version-flag/plan.md (Phase 1, T1). living-docs-exempt — one line of `mg --version`, described in the plan.
import fs from 'node:fs';
import path from 'node:path';

/** `<name> <version>` of the package.json of the install folder: what `mg --version` prints. */
export function versionLine(root) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    if (typeof pkg.name === 'string' && typeof pkg.version === 'string') return `${pkg.name} ${pkg.version}`;
  } catch {
    // no file, or not JSON: said below
  }
  return 'mg: unknown version (no package.json in the install folder)';
}
