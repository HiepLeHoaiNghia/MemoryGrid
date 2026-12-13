// plan-exempt — plans/ms-261129-learn-tool-core-engine/plan.md (Phase 3, approved: APPROVE: build ms-261129-learn-tool-core-engine). living-docs-exempt — behaviour is written in the learn-tool skill.
//
// Where the skills an agent learned live. Shared by the mount script and the stale scan so both look in the same place.
// Order: --vault flag, the writable vault of vaults.yaml, MG_MEMORY_VAULT, then the MemoryGrid folder the installer recorded in <config>/memorygrid/root,
// then ~/MemoryGrid. The last two answer only when the folder is a vault of the notes kind (it has knowledge/): the installer of the engine records the ENGINE
// checkout as that root, and learned skills must never be created inside a checkout that the next update replaces. With no vault the answer is undefined and
// the learn-tool skill tells the person to run `mg memory init --into <folder>`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readVaultConfig, writableVault } from '../memory-core/vault-config.mjs';

function vaultFromConfig(env, log) {
  try {
    const config = readVaultConfig({ env });
    return config ? writableVault(config).path : undefined;
  } catch (e) {
    log(`SKIP vaults.yaml: ${e.message}`);
    return undefined;
  }
}

const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const vaultOrUndefined = (folder) => (folder && isDir(path.join(folder, 'knowledge')) ? folder : undefined);

function recordedRoot(env, home) {
  const file = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'memorygrid', 'root');
  try {
    return vaultOrUndefined(fs.readFileSync(file, 'utf8').split('\n')[0].trim());
  } catch {
    return undefined;
  }
}

export function resolveLearnedVault({ flag, env = process.env, home = os.homedir(), log = () => {} } = {}) {
  return flag || vaultFromConfig(env, log) || env.MG_MEMORY_VAULT || recordedRoot(env, home) || vaultOrUndefined(path.join(home, 'MemoryGrid'));
}
