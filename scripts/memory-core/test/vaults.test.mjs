// plan: plans/ms-261124-engine-scope-allowlist/plan.md (steps 8-11). living-docs-exempt — test of scripts/memory-core/vaults.mjs.
//
// A user chooses folders (vaults) and creates folders inside them freely. Search must cover every configured vault with addresses of the
// form <vault>/<path>; nothing outside a vault is reachable; a note hidden by .gitignore is counted, not silently lost; and with no
// configuration everything behaves as it did with one MG_MEMORY_VAULT.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readVaultConfig, openVaults, openFromEnv, describeVaults, defaultVaultRoot } from '../vaults.mjs';

function tmp(prefix) {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `${prefix}-`));
}
function put(root, rel, text) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
}
const done = (...dirs) => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
function config(dir, vaults) {
  const file = path.join(dir, 'vaults.yaml');
  fs.writeFileSync(file, `vaults:\n${vaults.map((v) => `  - ${Object.entries(v).map(([k, val], i) => `${i ? '    ' : ''}${k}: ${JSON.stringify(val)}`).join('\n')}`).join('\n')}\n`);
  return file;
}
const down = async () => ({ reachable: false, models: [] }); // an Ollama that is not running

test('two vaults: one search covers both, results carry <vault>/<path>, get and path_prefix route by the vault name', async () => {
  const a = tmp('va-a'), b = tmp('va-b'), cfgDir = tmp('va-cfg'), data = tmp('va-data');
  try {
    put(a, 'ideas/one.md', '# One\n\nzebrafishalpha lives here\n');
    put(b, 'journal/two.md', '# Two\n\nzebrafishbeta lives here\n');
    const file = config(cfgDir, [{ name: 'work', path: a }, { name: 'home', path: b }]);
    const set = await openVaults(readVaultConfig({ file }), { dataBase: data, probe: down });
    await set.reindex({ full: true });
    const hits = await set.search('zebrafishalpha OR zebrafishbeta');
    assert.deepEqual(hits.map((h) => h.path).sort(), ['home/journal/two.md', 'work/ideas/one.md']);
    assert.equal((await set.get('work/ideas/one.md')).content.includes('zebrafishalpha'), true);
    assert.equal((await set.get('work/ideas/one.md')).path, 'work/ideas/one.md');
    const onlyHome = await set.search('zebrafishalpha OR zebrafishbeta', { filter: { path_prefix: 'home/' } });
    assert.deepEqual(onlyHome.map((h) => h.path), ['home/journal/two.md']);
    await set.close();
  } finally { done(a, b, cfgDir, data); }
});

test('a folder created later inside a vault is searchable after the next reindex, with nothing declared', async () => {
  const a = tmp('va-a'), cfgDir = tmp('va-cfg'), data = tmp('va-data');
  try {
    put(a, 'first.md', '# First\n\nzebrafishfirst\n');
    const set = await openVaults(readVaultConfig({ file: config(cfgDir, [{ name: 'notes', path: a }]) }), { dataBase: data, probe: down });
    await set.reindex({ full: true });
    assert.deepEqual(await set.search('zebrafishnewfolder'), []);
    put(a, 'brand/new/folder/idea.md', '# Idea\n\nzebrafishnewfolder\n');
    await set.reindex();
    assert.deepEqual((await set.search('zebrafishnewfolder')).map((h) => h.path), ['notes/brand/new/folder/idea.md']);
    await set.close();
  } finally { done(a, cfgDir, data); }
});

test('a note hidden by .gitignore is counted and reported, and respect_gitignore: false makes it searchable', async () => {
  const a = tmp('va-a'), cfgDir = tmp('va-cfg'), data = tmp('va-data'), data2 = tmp('va-data2');
  try {
    put(a, 'tracked.md', '# Tracked\n\nzebrafishtracked\n');
    put(a, 'private/secretplan.md', '# Plan\n\nzebrafishhidden\n');
    put(a, '.gitignore', 'private/\n');
    execFileSync('git', ['-C', a, 'init', '-q']);
    execFileSync('git', ['-C', a, 'add', '-f', '--', 'tracked.md', '.gitignore'], { stdio: 'ignore' });
    const strict = readVaultConfig({ file: config(cfgDir, [{ name: 'notes', path: a }]) });
    const [status] = await describeVaults(strict, { probe: down });
    assert.equal(status.hidden_by_gitignore, 1, 'the ignored note is counted, not silently lost');
    const set = await openVaults(strict, { dataBase: data, probe: down });
    await set.reindex({ full: true });
    assert.deepEqual(await set.search('zebrafishhidden'), []);
    await set.close();

    const open = readVaultConfig({ file: config(cfgDir, [{ name: 'notes', path: a, respect_gitignore: false }]) });
    assert.equal((await describeVaults(open, { probe: down }))[0].hidden_by_gitignore, 0);
    const set2 = await openVaults(open, { dataBase: data2, probe: down });
    await set2.reindex({ full: true });
    assert.deepEqual((await set2.search('zebrafishhidden')).map((h) => h.path), ['notes/private/secretplan.md']);
    await set2.close();
  } finally { done(a, cfgDir, data, data2); }
});

test('include and exclude are folder prefixes inside the vault', async () => {
  const a = tmp('va-a'), cfgDir = tmp('va-cfg'), data = tmp('va-data');
  try {
    put(a, 'keep/a.md', '# A\n\nzebrafishkeep\n');
    put(a, 'keep/skip/b.md', '# B\n\nzebrafishskip\n');
    put(a, 'other/c.md', '# C\n\nzebrafishother\n');
    const file = config(cfgDir, [{ name: 'n', path: a, include: ['keep/'], exclude: ['keep/skip/'] }]);
    const set = await openVaults(readVaultConfig({ file }), { dataBase: data, probe: down });
    await set.reindex({ full: true });
    assert.deepEqual((await set.search('zebrafishkeep OR zebrafishskip OR zebrafishother')).map((h) => h.path), ['n/keep/a.md']);
    await set.close();
  } finally { done(a, cfgDir, data); }
});

test('nothing outside a vault is reachable: traversal, an unknown vault name and a path without a vault name all return null', async () => {
  const a = tmp('va-a'), outside = tmp('va-out'), cfgDir = tmp('va-cfg'), data = tmp('va-data');
  try {
    put(a, 'in.md', '# In\n\nzebrafishin\n');
    put(outside, 'out.md', '# Out\n\nzebrafishout\n');
    const set = await openVaults(readVaultConfig({ file: config(cfgDir, [{ name: 'notes', path: a }]) }), { dataBase: data, probe: down });
    await set.reindex({ full: true });
    const rel = path.relative(a, path.join(outside, 'out.md'));
    assert.equal(await set.get(`notes/${rel}`), null);
    assert.equal(await set.get('notes/../../etc/passwd'), null);
    assert.equal(await set.get('nosuchvault/in.md'), null);
    assert.equal(await set.get('in.md'), null, 'a path must start with a vault name');
    assert.deepEqual(await set.search('zebrafishout'), []);
    await set.close();
  } finally { done(a, outside, cfgDir, data); }
});

test('a bad config is refused with a message that names the entry: duplicate name, missing folder, unknown semantic value, unsafe name', () => {
  const a = tmp('va-a'), cfgDir = tmp('va-cfg');
  try {
    const read = (vaults) => () => readVaultConfig({ file: config(cfgDir, vaults) });
    assert.throws(read([{ name: 'x', path: a }, { name: 'x', path: a }]), /duplicate vault name "x"/);
    assert.throws(read([{ name: 'x', path: path.join(a, 'nope') }]), /vault "x".*does not exist/);
    assert.throws(read([{ name: 'x', path: a, semantic: 'maybe' }]), /vault "x".*semantic/);
    assert.throws(read([{ name: 'a/b', path: a }]), /vault name "a\/b"/);
    assert.throws(read([{ path: a }]), /needs a name/);
    assert.equal(readVaultConfig({ file: path.join(cfgDir, 'absent.yaml') }), null, 'no file means no configuration, not an error');
  } finally { done(a, cfgDir); }
});

test('with no configuration one MG_MEMORY_VAULT behaves as before: no vault name in the path', async () => {
  const a = tmp('va-a'), data = tmp('va-data'), cfgDir = tmp('va-cfg');
  try {
    put(a, 'notes/solo.md', '# Solo\n\nzebrafishsolo\n');
    const backend = await openFromEnv({ MG_MEMORY_VAULT: a, MG_MEMORY_DATA: data, MG_MEMORY_VAULTS_FILE: path.join(cfgDir, 'absent.yaml'), MG_MEMORY_EMBED_MODEL: '' });
    backend.reindex({ full: true });
    assert.deepEqual((await backend.search('zebrafishsolo')).map((h) => h.path), ['notes/solo.md']);
    assert.equal(defaultVaultRoot({ MG_MEMORY_VAULT: a, MG_MEMORY_VAULTS_FILE: path.join(cfgDir, 'absent.yaml') }), a);
    await backend.close();
  } finally { done(a, data, cfgDir); }
});

test('status says why vector search is off: not configured, Ollama not reachable, model not pulled, model without a measured floor', async () => {
  const a = tmp('va-a'), cfgDir = tmp('va-cfg');
  try {
    const cfg = (extra) => readVaultConfig({ file: config(cfgDir, [{ name: 'n', path: a, ...extra }]) });
    const why = async (c, env, probe) => (await describeVaults(c, { env, probe }))[0].semantic;
    assert.deepEqual(await why(cfg({ semantic: 'off' }), {}, down), { on: false, reason: 'turned off in the vault settings' });
    const unreachable = await why(cfg({}), {}, down);
    assert.equal(unreachable.on, false);
    assert.match(unreachable.reason, /Ollama is not reachable/);
    assert.match(unreachable.hint, /Ollama and about 1\.2 GB/);
    const notPulled = await why(cfg({}), {}, async () => ({ reachable: true, models: ['other-model'] }));
    assert.match(notPulled.reason, /model bge-m3 is not pulled/);
    const unmeasured = await why(cfg({}), { MG_MEMORY_EMBED_MODEL: 'some-new-model' }, async () => ({ reachable: true, models: ['some-new-model'] }));
    assert.match(unmeasured.reason, /no measured similarity floor/);
    const on = await why(cfg({}), {}, async () => ({ reachable: true, models: ['bge-m3:latest'] }));
    assert.deepEqual({ on: on.on, model: on.model }, { on: true, model: 'bge-m3' });
  } finally { done(a, cfgDir); }
});
