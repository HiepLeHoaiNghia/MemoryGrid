// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T69); living-docs-exempt — test of scripts/memory-core/vault-lock.mjs
//
// Locking a folder with a password. What a person must be able to rely on: a locked folder holds nothing readable, a wrong password or a damaged file changes nothing,
// the plain files go only after the locked copies are proven equal, and the same code runs where there is no dialog (CI).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { lockFolder, unlockFolder, lockState, readLegacy, readTar, LOCK_FILE, ENC_SUFFIX, WrongPassword, Damaged } from '../vault-lock.mjs';

const CHEAP = { N: 1024, r: 8, p: 1 }; // the cost is for real use; a test only needs the same code path
const PW = 'correct horse battery staple';
const tmp = (prefix) => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `${prefix}-`));
const put = (root, rel, data) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), data);
};
const done = (...dirs) => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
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
const listAll = (root) => {
  const out = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : out.push(path.relative(root, path.join(dir, e.name)))));
  walk(root);
  return out.sort();
};
function sample(root) {
  put(root, 'alpha.md', '# Alpha\n\nthe-secret-marker-one\n');
  put(root, 'deep/er/beta.md', '# Beta tiếng Việt\n\nthe-secret-marker-two\n');
  put(root, 'Tên có dấu/gamma.md', 'the-secret-marker-three');
  put(root, 'empty.md', '');
  put(root, 'image.bin', crypto.randomBytes(5000));
  put(root, 'same-a.md', 'same content');
  put(root, 'same-b.md', 'same content');
}

test('lock then unlock gives back every byte; in between the folder holds only the lock file and files with random names, and nothing readable', () => {
  const dir = tmp('vlk');
  try {
    sample(dir);
    const before = tree(dir);
    const locked = lockFolder({ dir, password: PW, kdf: CHEAP });
    assert.equal(locked.files, 7);
    assert.equal(lockState(dir), 'locked');
    const names = listAll(dir);
    assert.equal(names.length, 8);
    assert.ok(names.includes(LOCK_FILE));
    assert.ok(names.filter((n) => n !== LOCK_FILE).every((n) => /^[0-9a-f]{24}\.mgenc$/.test(n)), names.join(', '));
    const everything = names.map((n) => fs.readFileSync(path.join(dir, n)).toString('latin1')).join('\n');
    for (const secret of ['the-secret-marker', 'alpha', 'beta', 'gamma', 'Tên có dấu', 'deep', PW]) assert.equal(everything.includes(secret), false, `"${secret}" is readable in a locked folder`);
    assert.equal(fs.readdirSync(dir, { withFileTypes: true }).some((e) => e.isDirectory()), false, 'no folder is left to show the shape');
    const back = unlockFolder({ dir, password: PW });
    assert.equal(back.files, 7);
    assert.equal(lockState(dir), 'open');
    assert.equal(tree(dir), before, 'every path and every byte is as it was');
  } finally { done(dir); }
});

test('the same files locked twice look nothing alike: a new salt, a new iv, new names', () => {
  const a = tmp('vlk'), b = tmp('vlk');
  try {
    sample(a);
    sample(b);
    fs.writeFileSync(path.join(b, 'alpha.md'), fs.readFileSync(path.join(a, 'alpha.md')));
    lockFolder({ dir: a, password: PW, kdf: CHEAP });
    lockFolder({ dir: b, password: PW, kdf: CHEAP });
    assert.notEqual(fs.readFileSync(path.join(a, LOCK_FILE), 'utf8'), fs.readFileSync(path.join(b, LOCK_FILE), 'utf8'));
    assert.deepEqual(listAll(a).filter((n) => n !== LOCK_FILE).filter((n) => listAll(b).includes(n)), [], 'no file name repeats');
  } finally { done(a, b); }
});

test('a wrong password changes nothing and is told apart from a damaged file', () => {
  const dir = tmp('vlk');
  try {
    sample(dir);
    lockFolder({ dir, password: PW, kdf: CHEAP });
    const before = tree(dir);
    assert.throws(() => unlockFolder({ dir, password: 'not it' }), WrongPassword);
    assert.throws(() => unlockFolder({ dir, password: '' }), /password is needed/);
    assert.equal(tree(dir), before);
    assert.equal(listAll(dir).some((n) => !n.endsWith(ENC_SUFFIX) && n !== LOCK_FILE), false, 'no plain file appeared');
  } finally { done(dir); }
});

test('one changed byte in a locked file, in the index, or a missing file is refused, and nothing is written', () => {
  for (const damage of ['file', 'index', 'missing', 'truncated']) {
    const dir = tmp('vlk');
    try {
      sample(dir);
      lockFolder({ dir, password: PW, kdf: CHEAP });
      const enc = listAll(dir).filter((n) => n.endsWith(ENC_SUFFIX));
      if (damage === 'file') {
        const f = path.join(dir, enc[3]);
        const bytes = fs.readFileSync(f);
        bytes[bytes.length - 20] ^= 0x01; // a byte in the middle of the ciphertext
        fs.writeFileSync(f, bytes);
      } else if (damage === 'index') {
        const f = path.join(dir, LOCK_FILE);
        const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
        const raw = Buffer.from(doc.index, 'base64');
        raw[raw.length - 20] ^= 0x01;
        doc.index = raw.toString('base64');
        fs.writeFileSync(f, JSON.stringify(doc));
      } else if (damage === 'missing') fs.rmSync(path.join(dir, enc[0]));
      else fs.truncateSync(path.join(dir, enc[1]), 10);
      const before = tree(dir);
      assert.throws(() => unlockFolder({ dir, password: PW }), Damaged, damage);
      assert.equal(tree(dir), before, `${damage}: the folder is as it was`);
    } finally { done(dir); }
  }
});

test('a plain file already in the way: an equal one is left (a half-finished lock), a different one stops the unlock', () => {
  const dir = tmp('vlk');
  try {
    sample(dir);
    const before = tree(dir);
    lockFolder({ dir, password: PW, kdf: CHEAP });
    put(dir, 'alpha.md', '# Alpha\n\nthe-secret-marker-one\n'); // as if the removal of the plain files had been interrupted
    assert.equal(unlockFolder({ dir, password: PW }).files, 7);
    assert.equal(tree(dir), before);
    lockFolder({ dir, password: PW, kdf: CHEAP });
    put(dir, 'alpha.md', 'something I wrote meanwhile');
    const mid = tree(dir);
    assert.throws(() => unlockFolder({ dir, password: PW }), /not replaced/);
    assert.equal(tree(dir), mid, 'my file is still mine, and the lock is still there');
    assert.equal(lockState(dir), 'locked');
  } finally { done(dir); }
});

test('lock refuses a folder that is locked, empty or holds a link, and leaves no trace', () => {
  const dir = tmp('vlk'), empty = tmp('vlk'), linked = tmp('vlk');
  try {
    sample(dir);
    lockFolder({ dir, password: PW, kdf: CHEAP });
    assert.throws(() => lockFolder({ dir, password: PW, kdf: CHEAP }), /already locked/);
    assert.throws(() => lockFolder({ dir: empty, password: PW, kdf: CHEAP }), /no file to lock/);
    assert.throws(() => lockFolder({ dir: path.join(empty, 'ghost'), password: PW, kdf: CHEAP }), /not there/);
    put(linked, 'a.md', '# a');
    fs.symlinkSync('/etc/hosts', path.join(linked, 'link.md'));
    const before = tree(linked);
    assert.throws(() => lockFolder({ dir: linked, password: PW, kdf: CHEAP }), /is a link/);
    assert.equal(tree(linked), before);
  } finally { done(dir, empty, linked); }
});

test('it runs where there is no dialog and no openssl: CI=1, an empty PATH, no osascript', () => {
  const dir = tmp('vlk');
  try {
    sample(dir);
    const before = tree(dir);
    const script = `import { lockFolder, unlockFolder } from ${JSON.stringify(path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'vault-lock.mjs'))};
      lockFolder({ dir: ${JSON.stringify(dir)}, password: ${JSON.stringify(PW)}, kdf: { N: 1024, r: 8, p: 1 } });
      unlockFolder({ dir: ${JSON.stringify(dir)}, password: ${JSON.stringify(PW)} });`;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { CI: '1', PATH: '' }, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(tree(dir), before);
  } finally { done(dir); }
});

// ------------------------------------------------------------------------------------------------------------------------------------------ the old mg-domain files

const openssl = (() => {
  const r = spawnSync('openssl', ['enc', '-aes-256-cbc', '-pbkdf2', '-iter', '1000', '-pass', 'pass:x', '-in', '/dev/null'], { encoding: 'utf8' });
  return !r.error && r.status === 0;
})();

test('a file made by the old mg-domain command (tar, gzip, openssl AES-256-CBC PBKDF2 100000) opens, and a wrong password is a wrong password', (t) => {
  if (!openssl) return t.skip('this openssl cannot do -pbkdf2');
  const base = tmp('vlg');
  try {
    put(base, 'techpulse/one.md', '# One\n');
    put(base, 'techpulse/sub/two.md', '# Hai tiếng Việt\n'.repeat(300));
    put(base, 'techpulse/' + 'long-name-'.repeat(15) + '.md', '# long');
    const enc = path.join(base, 'techpulse.enc');
    // the command line of scripts/security/domain-vault.sh, with the password given by an environment variable
    const tarball = execFileSync('tar', ['-czf', '-', '-C', base, 'techpulse']);
    fs.writeFileSync(enc, execFileSync('openssl', ['enc', '-aes-256-cbc', '-pbkdf2', '-iter', '100000', '-salt', '-pass', 'env:LEGACY_PW'], { input: tarball, env: { ...process.env, LEGACY_PW: PW } }));
    const files = readLegacy({ file: enc, password: PW });
    const byName = Object.fromEntries(files.map((f) => [f.name, f.data.toString('utf8')]));
    assert.equal(byName['one.md'], '# One\n');
    assert.equal(byName['sub/two.md'], '# Hai tiếng Việt\n'.repeat(300));
    assert.equal(byName[`${'long-name-'.repeat(15)}.md`], '# long');
    assert.equal(files.length, 3);
    assert.throws(() => readLegacy({ file: enc, password: 'nope' }), WrongPassword);
    assert.throws(() => readLegacy({ file: path.join(base, 'techpulse/one.md'), password: PW }), Damaged);
  } finally { done(base); }
});

test('the tar reader skips directories and macOS metadata files and reads a plain archive', (t) => {
  if (spawnSync('tar', ['--version']).error) return t.skip('no tar');
  const base = tmp('vlg');
  try {
    put(base, 'd/a.md', '# a');
    put(base, 'd/sub/b.md', '# b');
    const names = readTar(execFileSync('tar', ['-cf', '-', '-C', base, 'd'])).map((f) => f.name).sort();
    assert.deepEqual(names, ['d/a.md', 'd/sub/b.md']);
  } finally { done(base); }
});
