// plan: plans/ms-261124-engine-scope-allowlist/plan.md (step 12). living-docs-exempt — test of vaultRoot() and of the commands that follow it.
//
// mg knowledge, learned, retro and route wrote into folders fixed inside the install checkout, so a person's notes had to live in the engine
// folder under those exact names. They now follow the first configured vault, and fall back to the old place when there is none.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MG_ROOT } from '../_root.mjs';
import { INSTALL_ROOT, vaultRoot, isMemoryGridRepo } from '../../scripts/mg-cli/lib/target-root.mjs'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 46, T129)

const MG = path.join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');
const scratch = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-vroot-')));

function withEnv(env, fn) {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return fn(); } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}

test('vaultRoot: the test seam wins, then the first configured vault, then the install folder; a bad file throws and names the entry', () => {
  const d = scratch();
  try {
    const notes = path.join(d, 'notes');
    fs.mkdirSync(notes);
    const file = path.join(d, 'vaults.yaml');
    fs.writeFileSync(file, `vaults:\n  - name: first\n    path: ${JSON.stringify(notes)}\n  - name: second\n    path: ${JSON.stringify(d)}\n`);
    assert.equal(withEnv({ MG_INSTALL_ROOT_OVERRIDE: '/seam', MG_MEMORY_VAULTS_FILE: file }, vaultRoot), '/seam');
    assert.equal(withEnv({ MG_INSTALL_ROOT_OVERRIDE: undefined, MG_MEMORY_VAULTS_FILE: file }, vaultRoot), notes);
    // No vaults file: a MemoryGrid repository is its own vault (the install folder); the engine's install folder is not, and writing notes into it is refused (Phase 46, T129).
    const noFile = { MG_INSTALL_ROOT_OVERRIDE: undefined, MG_MEMORY_VAULTS_FILE: path.join(d, 'absent.yaml') };
    if (isMemoryGridRepo(INSTALL_ROOT)) assert.equal(withEnv(noFile, vaultRoot), INSTALL_ROOT);
    else assert.throws(() => withEnv(noFile, vaultRoot), /no vault to keep this in/);
    fs.writeFileSync(file, 'vaults:\n  - name: "bad/name"\n    path: "/"\n');
    assert.throws(() => withEnv({ MG_INSTALL_ROOT_OVERRIDE: undefined, MG_MEMORY_VAULTS_FILE: file }, vaultRoot), /vault name "bad\/name"/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('mg learned add writes into the configured vault, and creates learning/learned.md there when it is not there yet', () => {
  const d = scratch();
  try {
    const notes = path.join(d, 'notes');
    fs.mkdirSync(notes);
    fs.writeFileSync(path.join(d, 'vaults.yaml'), `vaults:\n  - name: mine\n    path: ${JSON.stringify(notes)}\n`);
    const env = { ...process.env, MG_MEMORY_VAULTS_FILE: path.join(d, 'vaults.yaml') };
    delete env.MG_INSTALL_ROOT_OVERRIDE;
    const r = spawnSync('node', ['--no-warnings', MG, 'learned', 'add', 'testing', 'a lesson text', '--condition=when a test passes but the feature is broken', '--source=this test', '--verify=read the file'], { encoding: 'utf8', env });
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    const written = fs.readFileSync(path.join(notes, 'learning', 'learned.md'), 'utf8');
    assert.match(written, /\| testing \| a lesson text \|/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('a bad vaults file stops mg learned with a message and writes nothing', () => {
  const d = scratch();
  try {
    fs.writeFileSync(path.join(d, 'vaults.yaml'), 'vaults:\n  - name: dup\n    path: "/"\n  - name: dup\n    path: "/"\n');
    const env = { ...process.env, MG_MEMORY_VAULTS_FILE: path.join(d, 'vaults.yaml') };
    delete env.MG_INSTALL_ROOT_OVERRIDE;
    const r = spawnSync('node', ['--no-warnings', MG, 'learned', 'add', 'testing', 'x', '--condition=when a test passes but the feature is broken', '--source=s', '--verify=v'], { encoding: 'utf8', env });
    assert.notEqual(r.status, 0);
    assert.match(`${r.stdout}${r.stderr}`, /duplicate vault name "dup"/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

// plan ms-261124-vaults-single-index (step 3): who may be written into is what the person declared, not what happens to be listed first.
const learned = (env) => spawnSync('node', ['--no-warnings', MG, 'learned', 'add', 'testing', 'a lesson', '--condition=when a test passes but the feature is broken', '--source=s', '--verify=v'], { encoding: 'utf8', env });

test('mg learned writes into the first read-write vault, skipping read-only ones before it', () => {
  const d = scratch();
  try {
    const ro = path.join(d, 'ro'), rw = path.join(d, 'rw');
    fs.mkdirSync(ro); fs.mkdirSync(rw);
    fs.writeFileSync(path.join(d, 'vaults.yaml'), `vaults:\n  - name: ro\n    path: ${JSON.stringify(ro)}\n    mode: read\n  - name: rw\n    path: ${JSON.stringify(rw)}\n    mode: read-write\n`);
    const env = { ...process.env, MG_MEMORY_VAULTS_FILE: path.join(d, 'vaults.yaml') };
    delete env.MG_INSTALL_ROOT_OVERRIDE;
    const r = learned(env);
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.equal(fs.existsSync(path.join(ro, 'learning')), false, 'the read-only vault is untouched');
    assert.match(fs.readFileSync(path.join(rw, 'learning', 'learned.md'), 'utf8'), /\| testing \| a lesson \|/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('with no read-write vault mg learned stops and names the file; nothing is written anywhere', () => {
  const d = scratch();
  try {
    const a = path.join(d, 'a');
    fs.mkdirSync(a);
    fs.writeFileSync(path.join(d, 'vaults.yaml'), `vaults:\n  - name: a\n    path: ${JSON.stringify(a)}\n    mode: read\n`);
    const env = { ...process.env, MG_MEMORY_VAULTS_FILE: path.join(d, 'vaults.yaml') };
    delete env.MG_INSTALL_ROOT_OVERRIDE;
    const r = learned(env);
    assert.notEqual(r.status, 0);
    assert.match(`${r.stdout}${r.stderr}`, /no writable vault in .*vaults\.yaml/);
    assert.equal(fs.readdirSync(a).length, 0);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
