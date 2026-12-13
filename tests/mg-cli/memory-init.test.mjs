// plan: plans/ms-261124-vaults-single-index/plan.md (step 4). living-docs-exempt — test of `mg memory init` and the preset files.
//
// A preset is DATA that writes a vaults.yaml the person can read and change: one suggested layout (`developer`, the owner's own), or one the
// person writes in the same format. It adds no hidden rule: after init, the file on disk is the whole configuration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MG_ROOT } from '../_root.mjs';
import { readVaultConfig } from '../../scripts/memory-core/vault-config.mjs';

const MG = path.join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');
const scratch = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-init-')));
function mg(args, d) {
  const env = { ...process.env, MG_MEMORY_VAULTS_FILE: path.join(d, 'cfg', 'vaults.yaml') };
  delete env.MG_INSTALL_ROOT_OVERRIDE;
  const r = spawnSync('node', ['--no-warnings', MG, ...args], { encoding: 'utf8', env });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('--dry-run says what it would create and writes nothing', () => {
  const d = scratch();
  try {
    const r = mg(['memory', 'init', '--preset', 'developer', '--into', path.join(d, 'notes'), '--dry-run'], d);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /would write .*vaults\.yaml/);
    assert.match(r.out, /would create .*knowledge/);
    assert.equal(fs.existsSync(path.join(d, 'cfg')), false);
    assert.equal(fs.existsSync(path.join(d, 'notes')), false);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('the developer preset creates its folders and a vaults.yaml that the reader accepts, with the first vault writable', () => {
  const d = scratch();
  try {
    const into = path.join(d, 'notes');
    const r = mg(['memory', 'init', '--preset', 'developer', '--into', into], d);
    assert.equal(r.code, 0, r.out);
    const cfg = readVaultConfig({ env: { MG_MEMORY_VAULTS_FILE: path.join(d, 'cfg', 'vaults.yaml') } });
    assert.equal(cfg.vaults.length, 1, 'one vault: splitting costs search quality');
    assert.equal(cfg.vaults[0].path, fs.realpathSync(into));
    assert.equal(cfg.vaults[0].mode, 'read-write');
    for (const f of ['knowledge', 'plans', 'learning', 'retro-log']) assert.equal(fs.statSync(path.join(into, f)).isDirectory(), true, `${f}/ exists`);
    // the commands that write notes find their folders without any further setup
    const env = { ...process.env, MG_MEMORY_VAULTS_FILE: path.join(d, 'cfg', 'vaults.yaml') };
    delete env.MG_INSTALL_ROOT_OVERRIDE;
    const learned = spawnSync('node', ['--no-warnings', MG, 'learned', 'add', 'testing', 'a lesson', '--condition=when a test passes but the feature is broken', '--source=s', '--verify=v'], { encoding: 'utf8', env });
    assert.equal(learned.status, 0, `${learned.stdout}${learned.stderr}`);
    assert.match(fs.readFileSync(path.join(into, 'learning', 'learned.md'), 'utf8'), /\| testing \| a lesson \|/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('no preset gives the smallest valid file (one vault on the folder) and creates no sub-folders', () => {
  const d = scratch();
  try {
    const into = path.join(d, 'mynotes');
    fs.mkdirSync(into);
    const r = mg(['memory', 'init', '--into', into], d);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(fs.readdirSync(into), []);
    const cfg = readVaultConfig({ env: { MG_MEMORY_VAULTS_FILE: path.join(d, 'cfg', 'vaults.yaml') } });
    assert.equal(cfg.vaults.length, 1);
    assert.equal(cfg.vaults[0].path, fs.realpathSync(into));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('a person can write their own preset in the same format and use it with --preset-file', () => {
  const d = scratch();
  try {
    fs.writeFileSync(path.join(d, 'mine.yaml'), 'name: mine\ndescription: only a journal and a recipes folder\nfolders: [journal, recipes]\nsearch:\n  mode: keyword\nvaults:\n  - name: me\n    path: .\n');
    const into = path.join(d, 'home');
    const r = mg(['memory', 'init', '--preset-file', path.join(d, 'mine.yaml'), '--into', into], d);
    assert.equal(r.code, 0, r.out);
    assert.equal(fs.statSync(path.join(into, 'recipes')).isDirectory(), true);
    assert.equal(fs.existsSync(path.join(into, 'knowledge')), false, 'only what the person listed');
    assert.equal(readVaultConfig({ env: { MG_MEMORY_VAULTS_FILE: path.join(d, 'cfg', 'vaults.yaml') } }).search.mode, 'keyword');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('refuses, writing nothing: an existing vaults.yaml, an unknown preset, a preset whose folder leaves the target, no --into', () => {
  const d = scratch();
  try {
    const into = path.join(d, 'notes');
    fs.mkdirSync(path.join(d, 'cfg'));
    fs.writeFileSync(path.join(d, 'cfg', 'vaults.yaml'), '# the person\'s own file\nvaults: []\n');
    const exists = mg(['memory', 'init', '--preset', 'developer', '--into', into], d);
    assert.notEqual(exists.code, 0);
    assert.match(exists.out, /already exists/);
    assert.equal(fs.readFileSync(path.join(d, 'cfg', 'vaults.yaml'), 'utf8').startsWith('# the person'), true, 'the file is untouched');
    assert.equal(fs.existsSync(into), false);
    fs.rmSync(path.join(d, 'cfg'), { recursive: true });
    const unknown = mg(['memory', 'init', '--preset', 'nosuch', '--into', into], d);
    assert.notEqual(unknown.code, 0);
    assert.match(unknown.out, /unknown preset "nosuch".*developer/);
    fs.writeFileSync(path.join(d, 'evil.yaml'), 'name: evil\nfolders: ["../outside"]\nvaults:\n  - name: e\n    path: .\n');
    const escape = mg(['memory', 'init', '--preset-file', path.join(d, 'evil.yaml'), '--into', into], d);
    assert.notEqual(escape.code, 0);
    assert.match(escape.out, /must stay inside/);
    assert.equal(fs.existsSync(path.join(d, 'outside')), false);
    const noInto = mg(['memory', 'init', '--preset', 'developer'], d);
    assert.notEqual(noInto.code, 0);
    assert.match(noInto.out, /--into/);
    assert.equal(fs.existsSync(path.join(d, 'cfg')), false);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
