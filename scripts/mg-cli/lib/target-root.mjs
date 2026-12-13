import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readVaultConfig, writableVault } from '../../memory-core/vault-config.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Where mg.mjs is installed — always MemoryGrid, regardless of cwd. Templates and other
// MemoryGrid-owned static assets (feature-doc.template.md, memorygrid-plan-template.md,
// feature-doc-compliance-check.sh) resolve against this, never against TARGET_ROOT.
//
// MG_INSTALL_ROOT_OVERRIDE (test-only seam, plan 260819-mg-cli-test-suite): when set, singleton-
// file commands (reminder.mjs/learned.mjs/route.mjs — none of which accept --root, since their
// target file is a fixed MemoryGrid path) resolve against this instead, so tests can point them
// at a scratch directory instead of the real repo. Unset in normal use — zero behavior change.
export const INSTALL_ROOT = process.env.MG_INSTALL_ROOT_OVERRIDE || path.resolve(__dirname, '..', '..', '..');
// Is this install folder a MemoryGrid REPOSITORY (the author's own, a worktree of it, the private app's code root)? Those are their own vault and may keep notes beside the code. The engine app's install folder is
// not: it is INSIDE the signed app, where a file written at run time breaks the signature and is lost on the next update. The test is the project registry, which is tracked in the repository, so every checkout has it.
// (plan-exempt — plans/ms-261204-engine-app/plan.md, Phase 46, T129; scripts/memory-core/vaults.mjs keeps the same test for the same reason.)
export const isMemoryGridRepo = (root) => existsSync(path.join(root, 'projects', '00-project-registry.md'));

/** The refusal of a command that writes when there is no vault and the install folder must not be written into. */
export const noVaultError = () => new Error('no vault to keep this in: the install folder is not a MemoryGrid repository and no vault is set up. Set one up first (the Setup of the app, or list it in ~/.config/memorygrid/vaults.yaml)');

// Where the person's NOTES live: mg knowledge, learned, retro and route write there. INSTALL_ROOT says where mg is installed; the two used
// to be the same folder, which forced a user's notes into the engine checkout. Order: the test seam, then the first vault the person declared
// read-write, then INSTALL_ROOT when it is a MemoryGrid repository (what these commands have always used when no vaults file exists there). A bad vaults file, or one with no
// read-write vault, throws and names the file; so does having no vault with an install folder that is not a repository: writing notes into the install folder would be worse than stopping.
export function vaultRoot(env = process.env, { installRoot = INSTALL_ROOT } = {}) {
  if (env.MG_INSTALL_ROOT_OVERRIDE) return env.MG_INSTALL_ROOT_OVERRIDE;
  const config = readVaultConfig({ env });
  if (config) return writableVault(config).path;
  if (isMemoryGridRepo(installRoot)) return installRoot;
  throw noVaultError();
}

// Where plan/doc artifacts for the CURRENT ticket actually live — the repo the agent is working
// in (for example `service-api` or `web-app`), not where mg.mjs happens to be installed.
export function resolveTargetRoot({ rootFlag, cwd = process.cwd() } = {}) {
  if (rootFlag) {
    const resolved = path.resolve(cwd, rootFlag);
    if (!existsSync(resolved)) {
      throw new Error(`--root path does not exist: ${resolved}`);
    }
    return resolved;
  }
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (top) return top;
  } catch {
    // not inside a git repo — fall through to INSTALL_ROOT
  }
  return INSTALL_ROOT;
}
