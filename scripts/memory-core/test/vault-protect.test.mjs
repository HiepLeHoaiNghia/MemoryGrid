// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T70); living-docs-exempt — test of scripts/memory-core/vault-protect.mjs
//
// Locking a folder of a vault: once it is locked it cannot be found any more by search, not even in the index files on the disk, and after the unlock it can; the vault says which of
// its folders are locked; the command never takes the password from an argument; and the folder locks itself again when the time is up.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readVaultConfig, openVaults } from '../vaults.mjs';
import { addVault, listVaults } from '../vault-admin.mjs';
import { lockPart, unlockPart, importLegacyPart, refreshIndex } from '../vault-protect.mjs';
import { lockState } from '../vault-lock.mjs';

const MG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'mg-cli', 'mg.mjs');
const CHEAP = { N: 1024, r: 8, p: 1 };
const PW = 'correct horse battery staple';
const tmp = (prefix) => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `${prefix}-`));
const put = (root, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
};
// maxRetries: the process that locks again runs on its own and may still be writing when a test ends (ENOTEMPTY); plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 37, T108)
const done = (...dirs) => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
const down = async () => ({ reachable: false, models: [] });

/** A vault with a public part and a secret part, the vaults file that names it, and a place for the index. */
function setup() {
  const vault = tmp('vpr-vault'), cfg = tmp('vpr-cfg'), data = tmp('vpr-data');
  put(vault, 'public/open.md', '# Open\n\nzebrafishpublic is here\n');
  put(vault, 'secret/hidden.md', '# Hidden\n\nzebrafishsecret is here\n');
  put(vault, 'secret/deep/more.md', '# More\n\nzebrafishdeeper is here\n');
  const file = path.join(cfg, 'vaults.yaml');
  addVault({ file, name: 'work', folder: vault });
  return { vault, cfg, data, file, options: { file, dataBase: data, probe: down, kdf: CHEAP } };
}
async function find(file, data, words) {
  const set = await openVaults(readVaultConfig({ file }), { dataBase: data, probe: down, autoEmbed: false });
  try {
    await set.reindex();
    return (await set.search(words)).map((h) => h.path).sort();
  } finally {
    await set.close();
  }
}
/** Every byte of every file under the data folder, as text: the index is the one place a locked note could still be read from. */
function indexText(data) {
  const out = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : out.push(fs.readFileSync(path.join(dir, e.name)).toString('latin1'))));
  walk(data);
  return out.join('\n');
}

test('lock: the folder cannot be found by search and its words are not in the index files; unlock: it can again', async () => {
  const s = setup();
  try {
    assert.deepEqual(await find(s.file, s.data, 'zebrafishpublic OR zebrafishsecret OR zebrafishdeeper'), ['work/public/open.md', 'work/secret/deep/more.md', 'work/secret/hidden.md']);
    assert.match(indexText(s.data), /zebrafishsecret/, 'before the lock the words are in the index (the check below means something)');
    const locked = await lockPart({ ...s.options, name: 'work', dir: 'secret', password: PW });
    assert.equal(locked.files, 2);
    assert.deepEqual(await find(s.file, s.data, 'zebrafishpublic OR zebrafishsecret OR zebrafishdeeper'), ['work/public/open.md']);
    const left = indexText(s.data);
    for (const word of ['zebrafishsecret', 'zebrafishdeeper']) assert.equal(left.includes(word), false, `"${word}" is still in the index files on the disk`);
    const back = await unlockPart({ ...s.options, name: 'work', dir: 'secret', password: PW });
    assert.equal(back.files, 2);
    assert.deepEqual(await find(s.file, s.data, 'zebrafishsecret'), ['work/secret/hidden.md']);
  } finally { done(s.vault, s.cfg, s.data); }
});

test('the vault says which of its folders are locked, and that is read from the disk, not remembered', async () => {
  const s = setup();
  try {
    assert.deepEqual(listVaults({ file: s.file }).vaults[0].protect, []);
    await lockPart({ ...s.options, name: 'work', dir: 'secret', password: PW });
    assert.deepEqual(listVaults({ file: s.file }).vaults[0].protect, [{ dir: 'secret/', state: 'locked' }]);
    assert.deepEqual(readVaultConfig({ file: s.file }).vaults[0].protect, ['secret/']);
    await unlockPart({ ...s.options, name: 'work', dir: 'secret', password: PW });
    assert.deepEqual(listVaults({ file: s.file }).vaults[0].protect, [{ dir: 'secret/', state: 'open' }], 'it stays in the list: the person may lock it again');
    fs.rmSync(path.join(s.vault, 'secret'), { recursive: true });
    assert.deepEqual(listVaults({ file: s.file }).vaults[0].protect, [{ dir: 'secret/', state: 'missing' }]);
  } finally { done(s.vault, s.cfg, s.data); }
});

test('a wrong password changes nothing, the index included; a folder outside the vault, a missing vault and a git root are refused', async () => {
  const s = setup();
  try {
    await lockPart({ ...s.options, name: 'work', dir: 'secret', password: PW });
    await assert.rejects(unlockPart({ ...s.options, name: 'work', dir: 'secret', password: 'not it' }), /wrong password/);
    assert.equal(lockState(path.join(s.vault, 'secret')), 'locked');
    await assert.rejects(lockPart({ ...s.options, name: 'work', dir: '../etc', password: PW }), /inside the vault/);
    await assert.rejects(lockPart({ ...s.options, name: 'ghost', dir: 'secret', password: PW }), /no vault named/);
    fs.mkdirSync(path.join(s.vault, '.git'));
    await assert.rejects(lockPart({ ...s.options, name: 'work', dir: '.', password: PW }), /\.git folder/);
  } finally { done(s.vault, s.cfg, s.data); }
});

test('with a time given the folder locks itself again, from a process that holds the password in memory only', async () => {
  const s = setup();
  const saved = process.env.MG_MEMORY_DATA;
  try {
    process.env.MG_MEMORY_DATA = s.data; // the process that locks again must refresh the same index
    await lockPart({ ...s.options, name: 'work', dir: 'secret', password: PW });
    await unlockPart({ ...s.options, name: 'work', dir: 'secret', password: PW, relockAfterMs: 400 });
    assert.equal(lockState(path.join(s.vault, 'secret')), 'open', 'open right after the unlock');
    // The lock file is written BEFORE the plain files are removed and the empty folders pruned (so a lock that dies half way can still be undone): "locked" is true while the process that
    // locks again is still working. Wait for the lock file AND for nothing but locked files to be left, or the test reads the folder in the middle of that work.
    const secret = path.join(s.vault, 'secret');
    const leftovers = () => (fs.existsSync(secret) ? fs.readdirSync(secret).filter((n) => !/\.mgenc$|^\.mglock$/.test(n)) : []);
    const deadline = Date.now() + 15_000;
    while ((lockState(secret) !== 'locked' || leftovers().length > 0) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    assert.equal(lockState(path.join(s.vault, 'secret')), 'locked', 'locked again without anyone asking');
    assert.deepEqual(fs.readdirSync(path.join(s.vault, 'secret')).filter((n) => !/\.mgenc$|^\.mglock$/.test(n)), [], 'only the locked files are left');
    // the lock file appears before the index is cleaned: the process that locks again is a separate one, so wait for it to finish
    const cleanBy = Date.now() + 15_000;
    while (indexText(s.data).includes('zebrafishsecret') && Date.now() < cleanBy) await new Promise((r) => setTimeout(r, 100));
    assert.equal(indexText(s.data).includes('zebrafishsecret'), false, 'and the index was refreshed by that process too');
  } finally {
    if (saved === undefined) delete process.env.MG_MEMORY_DATA;
    else process.env.MG_MEMORY_DATA = saved;
    done(s.vault, s.cfg, s.data);
  }
});

test('the command never takes the password from an argument; it takes it from the environment, a file or standard input, with CI=1 and no dialog tool', () => {
  const s = setup();
  try {
    const env = { PATH: path.dirname(process.execPath), HOME: s.cfg, MG_MEMORY_VAULTS_FILE: s.file, MG_MEMORY_DATA: s.data, CI: '1', NODE_NO_WARNINGS: '1' };
    const run = (args, extra = {}) => spawnSync(process.execPath, [MG, 'memory', 'vaults', ...args], { env: { ...env, ...extra.env }, input: extra.input, encoding: 'utf8' });
    const arg = run(['lock', 'work', '--dir', 'secret', `--password=${PW}`]);
    assert.notEqual(arg.status, 0, 'a password in an argument is not an option of the command');
    assert.equal(lockState(path.join(s.vault, 'secret')), 'open');
    assert.equal(arg.stdout.includes(PW) || arg.stderr.includes(PW) ? 'echoed' : 'quiet', 'quiet', 'and the password is not printed back');
    const none = run(['lock', 'work', '--dir', 'secret']);
    assert.notEqual(none.status, 0);
    assert.match(none.stderr, /no password/);
    const viaEnv = run(['lock', 'work', '--dir', 'secret', '--json'], { env: { MG_VAULT_PASSPHRASE: PW } });
    assert.equal(viaEnv.status, 0, viaEnv.stderr);
    assert.equal(JSON.parse(viaEnv.stdout).files, 2);
    assert.equal(lockState(path.join(s.vault, 'secret')), 'locked');
    const wrong = run(['unlock', 'work', '--dir', 'secret', '--password-stdin'], { input: 'nope\n' });
    assert.notEqual(wrong.status, 0);
    assert.match(wrong.stderr, /wrong password/);
    fs.writeFileSync(path.join(s.cfg, 'pw.txt'), `${PW}\n`);
    const viaFile = run(['unlock', 'work', '--dir', 'secret', '--password-file', path.join(s.cfg, 'pw.txt'), '--json']);
    assert.equal(viaFile.status, 0, viaFile.stderr);
    const again = run(['lock', 'work', '--dir', 'secret', '--password-stdin', '--json'], { input: `${PW}\n` });
    assert.equal(again.status, 0, again.stderr);
    const listed = JSON.parse(run(['list', '--json']).stdout);
    assert.deepEqual(listed.vaults[0].protect, [{ dir: 'secret/', state: 'locked' }]);
    const status = JSON.parse(spawnSync(process.execPath, [MG, 'memory', 'status', '--json'], { env, encoding: 'utf8' }).stdout);
    assert.equal(status.all[0].protect[0].state, 'locked', 'the status the app reads says it too');
  } finally { done(s.vault, s.cfg, s.data); }
});

const openssl = (() => {
  const r = spawnSync('openssl', ['enc', '-aes-256-cbc', '-pbkdf2', '-iter', '1000', '-pass', 'pass:x', '-in', '/dev/null'], { encoding: 'utf8' });
  return !r.error && r.status === 0;
})();

test('the old mg-domain file moves into a folder of the vault, locked the new way, and the notes are never written in the clear', async (t) => {
  if (!openssl) return t.skip('this openssl cannot do -pbkdf2');
  const s = setup();
  const base = tmp('vpr-old');
  try {
    put(base, 'techpulse/plan.md', '# Plan\n\nzebrafishlegacy is here\n');
    const enc = path.join(base, 'techpulse.enc');
    const tarball = execFileSync('tar', ['-czf', '-', '-C', base, 'techpulse']);
    fs.writeFileSync(enc, execFileSync('openssl', ['enc', '-aes-256-cbc', '-pbkdf2', '-iter', '100000', '-salt', '-pass', 'env:LEGACY_PW'], { input: tarball, env: { ...process.env, LEGACY_PW: PW } }));
    const got = await importLegacyPart({ ...s.options, name: 'work', dir: 'techpulse', enc, password: PW });
    assert.equal(got.files, 1);
    assert.equal(fs.readdirSync(path.join(s.vault, 'techpulse')).some((n) => n.endsWith('.md')), false, 'no note in the clear');
    assert.equal(indexText(s.data).includes('zebrafishlegacy'), false);
    await unlockPart({ ...s.options, name: 'work', dir: 'techpulse', password: PW });
    assert.match(fs.readFileSync(path.join(s.vault, 'techpulse', 'plan.md'), 'utf8'), /zebrafishlegacy/);
    assert.ok(fs.existsSync(enc), 'the old file is left where it was');
  } finally { done(s.vault, s.cfg, s.data, base); }
});

test('refreshing the index of a vault set that has no file does nothing and does not fail', async () => {
  await refreshIndex({ file: path.join(os.tmpdir(), 'mg-no-such-vaults.yaml') });
});
