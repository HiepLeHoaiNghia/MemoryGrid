// plan: plans/ms-261124-vaults-single-index/plan.md (steps 1-4b). living-docs-exempt — test of the single-index vault set.
//
// Several vaults are scopes over ONE index: splitting notes into folders must not change how they rank (measured 2026-11-24: merging
// separate indexes by rank cut hybrid hit@10 from 0.899 to 0.192 with 22 vaults), a query is embedded once, a read-only vault takes
// no writes, a symlink cannot lead out of a vault, and the search settings are the user's.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readVaultConfig, openVaults, describeVaults } from '../vaults.mjs';

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `${p}-`)));
function put(root, rel, text) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
}
const done = (...d) => d.forEach((x) => fs.rmSync(x, { recursive: true, force: true }));
const down = async () => ({ reachable: false, models: [] });
function config(dir, vaults, search) {
  const file = path.join(dir, 'vaults.yaml');
  const body = { vaults: vaults.map((v) => ({ ...v })), ...(search ? { search } : {}) };
  fs.writeFileSync(file, JSON.stringify(body)); // JSON is YAML
  return file;
}

test('splitting into vaults does not change the order of results: 2 vaults rank exactly like 1 vault holding the same files', async () => {
  const root = tmp('si-root'), cfg = tmp('si-cfg'), d1 = tmp('si-d1'), d2 = tmp('si-d2');
  try {
    for (const n of [1, 2, 3]) put(root, `a/strong${n}.md`, `# Quokka ${n}\n\n${'quokka '.repeat(8)}is the whole subject here\n`);
    put(root, 'b/weak.md', `# Weather\n\n${'rain wind sun cloud snow '.repeat(40)} one passing mention of quokka at the very end\n`);
    const one = await openVaults(readVaultConfig({ file: config(cfg, [{ name: 'all', path: root }]) }), { dataBase: d1, probe: down });
    const two = await openVaults(readVaultConfig({ file: config(cfg, [{ name: 'a', path: path.join(root, 'a') }, { name: 'b', path: path.join(root, 'b') }]) }), { dataBase: d2, probe: down });
    await one.reindex({ full: true });
    await two.reindex({ full: true });
    const order = async (set, strip) => (await set.search('quokka', { limit: 10 })).map((h) => h.path.replace(strip, ''));
    const expected = await order(one, /^all\//);
    assert.deepEqual(expected.slice(0, 3).sort(), ['a/strong1.md', 'a/strong2.md', 'a/strong3.md'], 'the three strong notes come first in one vault');
    assert.equal(expected[3], 'b/weak.md');
    assert.deepEqual(await order(two, /^$/), expected, 'the same order after splitting');
    await one.close(); await two.close();
  } finally { done(root, cfg, d1, d2); }
});

test('a query is embedded once however many vaults there are', async () => {
  const cfgDir = tmp('si-cfg'), data = tmp('si-d'), vs = [1, 2, 3].map((n) => tmp(`si-v${n}`));
  try {
    vs.forEach((v, i) => put(v, `n${i}.md`, `# Note ${i}\n\nzebrafish number ${i}\n`));
    let calls = 0;
    const embedder = { model: 'fake', multilingual: false, async embed(texts) { calls++; return texts.map((t) => [t.length % 7, t.length % 5, 1, 0.5]); } };
    const set = await openVaults(readVaultConfig({ file: config(cfgDir, vs.map((v, i) => ({ name: `v${i}`, path: v }))) }), { dataBase: data, probe: down, embedder, autoEmbed: false });
    await set.reindex({ full: true });
    await set.embedPending({});
    const before = calls;
    await set.search('zebrafish number', { limit: 5 });
    assert.equal(calls - before, 1, 'one query, one embedding');
    await set.close();
  } finally { done(cfgDir, data, ...vs); }
});

test('mode: read refuses writes; capture lands in the first read-write vault; with none, it says so and writes nothing', async () => {
  const cfgDir = tmp('si-cfg'), data = tmp('si-d'), data2 = tmp('si-d2'), a = tmp('si-a'), b = tmp('si-b'), c = tmp('si-c'), d = tmp('si-dd');
  try {
    put(a, 'x.md', '# A\n'); put(b, 'y.md', '# B\n'); put(c, 'z.md', '# C\n'); put(d, 'w.md', '# D\n');
    const read = async (vaults, dataBase) => openVaults(readVaultConfig({ file: config(cfgDir, vaults) }), { dataBase, probe: down });
    const mixed = await read([{ name: 'ro', path: a, mode: 'read' }, { name: 'rw', path: b, mode: 'read-write' }], data);
    const r = await mixed.capture('a plain thought about folders');
    assert.match(r.path, /^rw\/captures\//, 'goes to the writable vault, never the read-only one');
    assert.equal(fs.existsSync(path.join(a, 'captures')), false);
    await mixed.close();
    const none = await read([{ name: 'ro', path: c, mode: 'read' }, { name: 'ro2', path: d, mode: 'read' }], data2);
    await assert.rejects(async () => none.capture('this must not be written'), /no writable vault/);
    assert.equal(fs.existsSync(path.join(c, 'captures')) || fs.existsSync(path.join(d, 'captures')), false);
    await none.close();
  } finally { done(cfgDir, data, data2, a, b, c, d); }
});

test('a symlink that leads out of a vault is not indexed and cannot be read through the vault', async () => {
  const cfgDir = tmp('si-cfg'), data = tmp('si-d'), v = tmp('si-v'), outside = tmp('si-out');
  try {
    put(v, 'inside.md', '# Inside\n\nlemurinside\n');
    put(outside, 'secret.md', '# Secret\n\nlemuroutside\n');
    fs.symlinkSync(path.join(outside, 'secret.md'), path.join(v, 'link.md'));
    fs.symlinkSync(outside, path.join(v, 'linkdir'));
    const set = await openVaults(readVaultConfig({ file: config(cfgDir, [{ name: 'n', path: v }]) }), { dataBase: data, probe: down });
    await set.reindex({ full: true });
    assert.deepEqual((await set.search('lemurinside')).map((h) => h.path), ['n/inside.md']);
    assert.deepEqual(await set.search('lemuroutside'), []);
    assert.equal(await set.get('n/link.md'), null);
    assert.equal(await set.get('n/linkdir/secret.md'), null);
    await set.close();
  } finally { done(cfgDir, data, v, outside); }
});

test('settings are validated: mode must be read or read-write; search mode and min_score must make sense', () => {
  const cfgDir = tmp('si-cfg'), a = tmp('si-a');
  try {
    const bad = (vaults, search) => () => readVaultConfig({ file: config(cfgDir, vaults, search) });
    assert.throws(bad([{ name: 'x', path: a, mode: 'write' }]), /vault "x": mode must be read or read-write/);
    assert.throws(bad([{ name: 'x', path: a }], { mode: 'fuzzy' }), /search\.mode must be hybrid, keyword or semantic/);
    assert.throws(bad([{ name: 'x', path: a }], { min_score: 7 }), /search\.min_score must be a number between -1 and 1/);
    assert.equal(readVaultConfig({ file: config(cfgDir, [{ name: 'x', path: a }]) }).vaults[0].mode, 'read-write', 'the first vault is writable by default');
    assert.equal(readVaultConfig({ file: config(cfgDir, [{ name: 'x', path: a }, { name: 'y', path: a }]) }).vaults[1].mode, 'read', 'the others are read-only by default');
  } finally { done(cfgDir, a); }
});

test('search mode: keyword never asks the embedder; semantic with an embedder that is down falls back to keywords, no error', async () => {
  const cfgDir = tmp('si-cfg'), d1 = tmp('si-d1'), d2 = tmp('si-d2'), v = tmp('si-v');
  try {
    put(v, 'one.md', '# One\n\nplatypusword in the first note\n');
    let calls = 0;
    const live = { model: 'fake', multilingual: false, async embed(t) { calls++; return t.map(() => [1, 0, 0, 0]); } };
    const kw = await openVaults(readVaultConfig({ file: config(cfgDir, [{ name: 'n', path: v }], { mode: 'keyword' }) }), { dataBase: d1, probe: down, embedder: live, autoEmbed: false });
    await kw.reindex({ full: true });
    const before = calls;
    assert.deepEqual((await kw.search('platypusword')).map((h) => h.path), ['n/one.md']);
    assert.equal(calls, before, 'keyword mode never embeds a query');
    await kw.close();
    const broken = { model: 'fake', multilingual: false, async embed() { throw new Error('ollama is down'); } };
    const sem = await openVaults(readVaultConfig({ file: config(cfgDir, [{ name: 'n', path: v }], { mode: 'semantic' }) }), { dataBase: d2, probe: down, embedder: broken, autoEmbed: false });
    await sem.reindex({ full: true });
    assert.deepEqual((await sem.search('platypusword')).map((h) => h.path), ['n/one.md'], 'falls back to keywords');
    await sem.close();
  } finally { done(cfgDir, d1, d2, v); }
});

test('a model without a measured floor is usable when the user sets min_score, and status says the floor is theirs and unmeasured', async () => {
  const cfgDir = tmp('si-cfg'), a = tmp('si-a');
  try {
    const up = async () => ({ reachable: true, models: ['my-model:latest'] });
    const without = readVaultConfig({ file: config(cfgDir, [{ name: 'x', path: a }], { model: 'my-model' }) });
    const [refused] = await describeVaults(without, { probe: up });
    assert.equal(refused.semantic.on, false);
    assert.match(refused.semantic.reason, /no measured similarity floor/);
    assert.match(refused.semantic.hint, /min_score/, 'tells the person how to turn it on');
    const withFloor = readVaultConfig({ file: config(cfgDir, [{ name: 'x', path: a }], { model: 'my-model', min_score: 0.4 }) });
    const [ok] = await describeVaults(withFloor, { probe: up });
    assert.equal(ok.semantic.on, true);
    assert.equal(ok.semantic.model, 'my-model');
    assert.match(ok.semantic.floor, /set by you, not measured/);
  } finally { done(cfgDir, a); }
});
