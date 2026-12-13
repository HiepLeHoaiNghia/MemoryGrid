// plan-exempt — plans/ms-261129-learn-any-source/plan.md (approved: APPROVE: build ms-261129-learn-any-source). living-docs-exempt — test of scripts/agent-config/learned-vault.mjs.
//
// Where the learned skills live: the vault. Order of choice: the --vault flag, the writable vault of vaults.yaml, MG_MEMORY_VAULT, and last the MemoryGrid folder
// the installer recorded in <config>/memorygrid/root. The vault of the owner is the MemoryGrid repository itself, so a machine with no vault setting still finds it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveLearnedVault } from '../../scripts/agent-config/learned-vault.mjs';

function setup() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'learned-vault-')));
  const config = path.join(root, 'config');
  const mg = path.join(root, 'MemoryGrid');
  fs.mkdirSync(path.join(config, 'memorygrid'), { recursive: true });
  fs.mkdirSync(path.join(mg, 'knowledge'), { recursive: true }); // plan-exempt — plans/ms-261129-learn-tool-core-engine/plan.md: a folder is a vault of the owner's kind when it has knowledge/
  return { root, config, mg, env: { XDG_CONFIG_HOME: config } };
}

test('with nothing set and no recorded folder there is no vault', () => {
  const { root, env } = setup();
  try {
    assert.equal(resolveLearnedVault({ env, home: path.join(root, 'no-home') }), undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the recorded MemoryGrid folder is the last resort; a variable, a vaults.yaml and the flag each win over it, in that order', () => {
  const { root, config, mg, env } = setup();
  try {
    fs.writeFileSync(path.join(config, 'memorygrid', 'root'), `${mg}\n`);
    assert.equal(resolveLearnedVault({ env }), mg);
    const viaEnv = path.join(root, 'env-vault');
    fs.mkdirSync(viaEnv);
    assert.equal(resolveLearnedVault({ env: { ...env, MG_MEMORY_VAULT: viaEnv } }), viaEnv);
    const viaYaml = path.join(root, 'yaml-vault');
    fs.mkdirSync(viaYaml);
    fs.writeFileSync(path.join(config, 'memorygrid', 'vaults.yaml'), `vaults:\n  - name: main\n    path: ${viaYaml}\n`);
    assert.equal(resolveLearnedVault({ env: { ...env, MG_MEMORY_VAULT: viaEnv } }), fs.realpathSync(viaYaml));
    assert.equal(resolveLearnedVault({ flag: '/some/flag', env }), '/some/flag');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('negative: a recorded folder that does not exist is not a vault', () => {
  const { root, config, env } = setup();
  try {
    fs.writeFileSync(path.join(config, 'memorygrid', 'root'), `${path.join(root, 'gone')}\n`);
    assert.equal(resolveLearnedVault({ env, home: path.join(root, 'no-home') }), undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// plan-exempt — plans/ms-261129-learn-any-source/plan.md: on the owner's machine no root file was recorded, so the script found no vault; ~/MemoryGrid is the default.
test('with no setting and no recorded folder, ~/MemoryGrid is the vault when it exists; a recorded folder wins over it', () => {
  const { root, config, env } = setup();
  try {
    const home = path.join(root, 'home');
    fs.mkdirSync(path.join(home, 'MemoryGrid', 'knowledge'), { recursive: true });
    assert.equal(resolveLearnedVault({ env, home }), path.join(home, 'MemoryGrid'));
    const other = path.join(root, 'other-mg');
    fs.mkdirSync(path.join(other, 'knowledge'), { recursive: true });
    fs.writeFileSync(path.join(config, 'memorygrid', 'root'), `${other}\n`);
    assert.equal(resolveLearnedVault({ env, home }), other);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// plan-exempt — plans/ms-261129-learn-tool-core-engine/plan.md (Phase 2): an engine user's recorded root is the engine checkout; skills-learned/ must never be created inside it.
test('negative: an engine-like checkout (no knowledge/) is not a vault, whether it is the recorded root or ~/MemoryGrid; with no vault the answer is none', () => {
  const { root, config, env } = setup();
  try {
    const engine = path.join(root, 'engine-checkout');
    fs.mkdirSync(path.join(engine, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(config, 'memorygrid', 'root'), `${engine}\n`);
    const home = path.join(root, 'home');
    fs.mkdirSync(path.join(home, 'MemoryGrid', 'scripts'), { recursive: true });
    assert.equal(resolveLearnedVault({ env, home }), undefined);
    assert.equal(resolveLearnedVault({ env: { ...env, MG_MEMORY_VAULT: path.join(root, 'named') }, home }), path.join(root, 'named'), 'a folder the person names is taken as it is');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
