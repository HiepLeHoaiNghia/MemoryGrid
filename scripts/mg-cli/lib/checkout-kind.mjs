// plan: plans/261223-public-pm-ready/plan.md (Phase 3): taken out of scripts/machine/check.mjs so that `mg pm refresh`, which the engine ships, does not pull in the machine checks.
// living-docs-exempt — one function, used by docs/features/pm/pm-auto-refresh and docs/features/tooling/machine-setup.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';

const git = (cwd, args, env) => {
  try {
    return execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
};

/** 'main' (the clone itself), 'linked' (a git worktree of it) or 'none' (not a checkout). Real paths are compared, so /var and /private/var are the same place. */
export function checkoutKind(root, env) {
  const gitDir = git(root, ['rev-parse', '--absolute-git-dir'], env);
  const common = git(root, ['rev-parse', '--git-common-dir'], env);
  if (!gitDir || !common) return 'none';
  try {
    return realpathSync(path.resolve(root, common)) === realpathSync(gitDir) ? 'main' : 'linked';
  } catch {
    return 'none';
  }
}
