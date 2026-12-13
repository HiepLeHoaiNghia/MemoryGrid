// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T66); living-docs-exempt — test of scripts/memory-core/vault-admin.mjs
//
// Managing the vaults file: add, remove, switch on or off, sets. What a person must be able to rely on: their folders are never touched, a refused change
// writes nothing, and a vault that is switched off is gone from every search while the file keeps it.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readVaultConfig, openVaults } from '../vaults.mjs';
import { listVaults, addVault, removeVault, setEnabled, defineSet, dropSet, useSet } from '../vault-admin.mjs';

const tmp = (prefix) => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `${prefix}-`));
const put = (root, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
const done = (...dirs) => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
const down = async () => ({ reachable: false, models: [] });
/** A fingerprint of a whole folder: every path and every byte. */
function tree(root) {
  const hash = crypto.createHash('sha256');
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) {
      const full = path.join(dir, e.name);
      hash.update(path.relative(root, full));
      if (e.isDirectory()) walk(full);
      else hash.update(fs.readFileSync(full));
    }
  };
  walk(root);
  return hash.digest('hex');
}

test('add: a new file gets one writable vault, the next ones are read-only, the file reads back, and the folders are untouched', () => {
  const a = tmp('vadm-a'), b = tmp('vadm-b'), cfg = tmp('vadm-cfg');
  try {
    put(a, 'one.md', '# One\n');
    put(b, 'two.md', '# Two\n');
    const before = [tree(a), tree(b)];
    const file = path.join(cfg, 'sub', 'vaults.yaml');
    addVault({ file, name: 'work', folder: a });
    const state = addVault({ file, name: 'home', folder: b });
    assert.deepEqual(state.vaults.map((v) => [v.name, v.mode, v.enabled, v.folderPresent]), [['work', 'read-write', true, true], ['home', 'read', true, true]]);
    assert.deepEqual(readVaultConfig({ file }).vaults.map((v) => v.name), ['work', 'home']);
    assert.deepEqual([tree(a), tree(b)], before);
  } finally { done(a, b, cfg); }
});

test('add refuses a missing folder, a bad name, a repeated name and a bad mode, and writes nothing', () => {
  const a = tmp('vadm-a'), cfg = tmp('vadm-cfg');
  try {
    const file = path.join(cfg, 'vaults.yaml');
    addVault({ file, name: 'work', folder: a });
    const bytes = fs.readFileSync(file, 'utf8');
    assert.throws(() => addVault({ file, name: 'x', folder: path.join(a, 'nope') }), /does not exist/);
    assert.throws(() => addVault({ file, name: 'bad name', folder: a }), /not allowed/);
    assert.throws(() => addVault({ file, name: '../x', folder: a }), /not allowed/);
    assert.throws(() => addVault({ file, name: 'work', folder: a }), /already in/);
    assert.throws(() => addVault({ file, name: 'y', folder: a, mode: 'write' }), /mode must be/);
    assert.equal(fs.readFileSync(file, 'utf8'), bytes);
    assert.deepEqual(fs.readdirSync(cfg), ['vaults.yaml'], 'no temporary file is left behind');
  } finally { done(a, cfg); }
});

test('remove takes the vault out of the file and out of its sets, and never touches the folder; the last vault stays', () => {
  const a = tmp('vadm-a'), b = tmp('vadm-b'), cfg = tmp('vadm-cfg');
  try {
    put(a, 'one.md', '# One\n');
    put(b, 'two.md', '# Two\n');
    const file = path.join(cfg, 'vaults.yaml');
    addVault({ file, name: 'work', folder: a });
    addVault({ file, name: 'home', folder: b });
    defineSet({ file, name: 'only-home', vaults: ['home'] });
    defineSet({ file, name: 'both', vaults: ['work', 'home'] });
    useSet({ file, name: 'only-home' });
    const before = [tree(a), tree(b)];
    const state = removeVault({ file, name: 'home' });
    assert.deepEqual(state.vaults.map((v) => v.name), ['work']);
    assert.deepEqual(state.sets, { both: ['work'] }, 'a set left empty is dropped, the other keeps the remaining vault');
    assert.equal(state.activeSet, null, 'the active set that vanished is no longer active');
    assert.deepEqual([tree(a), tree(b)], before, 'both folders are byte-for-byte as they were');
    assert.throws(() => removeVault({ file, name: 'work' }), /last vault/);
    assert.throws(() => removeVault({ file, name: 'ghost' }), /no vault named/);
  } finally { done(a, b, cfg); }
});

test('switched off: the vault is in the file and in `all`, and out of what the service opens and what a search can reach', async () => {
  const a = tmp('vadm-a'), b = tmp('vadm-b'), cfg = tmp('vadm-cfg'), data = tmp('vadm-data');
  try {
    put(a, 'one.md', '# One\n\nzebrafishalpha\n');
    put(b, 'two.md', '# Two\n\nzebrafishbeta\n');
    const file = path.join(cfg, 'vaults.yaml');
    addVault({ file, name: 'work', folder: a });
    addVault({ file, name: 'home', folder: b });
    const search = async (config) => {
      const set = await openVaults(config, { dataBase: data, probe: down });
      await set.reindex({ full: true });
      const hits = (await set.search('zebrafishalpha OR zebrafishbeta')).map((h) => h.path).sort();
      await set.close();
      return hits;
    };
    assert.deepEqual(await search(readVaultConfig({ file })), ['home/two.md', 'work/one.md']);
    const after = setEnabled({ file, name: 'home', enabled: false });
    assert.equal(after.vaults.find((v) => v.name === 'home').enabled, false);
    const config = readVaultConfig({ file });
    assert.deepEqual(config.vaults.map((v) => v.name), ['work']);
    assert.deepEqual(config.all.map((v) => v.name), ['work', 'home']);
    assert.deepEqual(await search(config), ['work/one.md'], 'the switched-off vault cannot be found');
    setEnabled({ file, name: 'home', enabled: true });
    assert.deepEqual(await search(readVaultConfig({ file })), ['home/two.md', 'work/one.md']);
  } finally { done(a, b, cfg, data); }
});

test('the last vault that is on cannot be switched off, and a refused change writes nothing', () => {
  const a = tmp('vadm-a'), cfg = tmp('vadm-cfg');
  try {
    const file = path.join(cfg, 'vaults.yaml');
    addVault({ file, name: 'work', folder: a });
    const bytes = fs.readFileSync(file, 'utf8');
    assert.throws(() => setEnabled({ file, name: 'work', enabled: false }), /no vault is switched on/);
    assert.equal(fs.readFileSync(file, 'utf8'), bytes);
  } finally { done(a, cfg); }
});

test('a vault whose folder is not there may be off in the file (a cloud drive that is not mounted) but cannot be on', () => {
  const a = tmp('vadm-a'), b = tmp('vadm-b'), cfg = tmp('vadm-cfg');
  try {
    const file = path.join(cfg, 'vaults.yaml');
    addVault({ file, name: 'work', folder: a });
    addVault({ file, name: 'drive', folder: b });
    setEnabled({ file, name: 'drive', enabled: false });
    fs.rmSync(b, { recursive: true });
    assert.equal(listVaults({ file }).vaults.find((v) => v.name === 'drive').folderPresent, false);
    assert.deepEqual(readVaultConfig({ file }).vaults.map((v) => v.name), ['work'], 'the file still reads');
    assert.throws(() => setEnabled({ file, name: 'drive', enabled: true }), /does not exist/);
  } finally { done(a, b, cfg); }
});

test('sets: the active set decides what is read, a set may only hold vaults the file has, and dropping the active set reads every vault that is on', () => {
  const a = tmp('vadm-a'), b = tmp('vadm-b'), cfg = tmp('vadm-cfg');
  try {
    const file = path.join(cfg, 'vaults.yaml');
    addVault({ file, name: 'work', folder: a });
    addVault({ file, name: 'home', folder: b });
    assert.throws(() => defineSet({ file, name: 'x', vaults: ['ghost'] }), /does not have/);
    assert.throws(() => defineSet({ file, name: 'x', vaults: [] }), /at least one/);
    defineSet({ file, name: 'job', vaults: ['work'] });
    useSet({ file, name: 'job' });
    assert.deepEqual(readVaultConfig({ file }).vaults.map((v) => v.name), ['work']);
    assert.equal(readVaultConfig({ file }).activeSet, 'job');
    assert.throws(() => useSet({ file, name: 'ghost' }), /no set named/);
    dropSet({ file, name: 'job' });
    assert.deepEqual(readVaultConfig({ file }).vaults.map((v) => v.name), ['work', 'home']);
    assert.equal(readVaultConfig({ file }).activeSet, null);
  } finally { done(a, b, cfg); }
});

test('the comments and the other keys of a hand-written file survive an edit', () => {
  const a = tmp('vadm-a'), b = tmp('vadm-b'), cfg = tmp('vadm-cfg');
  try {
    const file = path.join(cfg, 'vaults.yaml');
    fs.writeFileSync(file, `# my notes, edited by hand\nsearch:\n  mode: keyword   # no Ollama here\nvaults:\n  - name: work\n    path: ${a}\n    include: [ideas/]\n`);
    addVault({ file, name: 'home', folder: b });
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /# my notes, edited by hand/);
    assert.match(text, /mode: keyword\s+# no Ollama here/);
    assert.match(text, /include:\s*\[\s*ideas\/\s*\]/);
    assert.deepEqual(readVaultConfig({ file }).vaults.map((v) => v.name), ['work', 'home']);
  } finally { done(a, b, cfg); }
});
