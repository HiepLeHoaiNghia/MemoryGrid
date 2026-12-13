// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T69); living-docs-exempt — described in the plan
// Locking a folder with a password, the same on macOS, Windows, Linux and in CI: only `node:crypto`, no `openssl`, no `osascript`, no dialog.
//
// What a locked folder looks like on disk: one file `.mglock` and one `<random>.mgenc` per file that was in it. Nothing else. The names and the shape of the folder are inside `.mglock`,
// encrypted, so a cloud service that holds the folder learns how many files there are and how big, and nothing about what they are called.
//
//   key       = scrypt(password, salt, N=2^15, r=8, p=1) -> 32 bytes, made once per lock
//   each file = "MGENC1" | iv (12) | AES-256-GCM(file) | tag (16)       a changed byte is refused, not decrypted into noise
//   .mglock   = JSON { version, kdf: { N, r, p, salt }, check, index }   `check` is a short text that must decrypt (a wrong password is told apart from a damaged file),
//               `index` is the encrypted list { id, path, size } of the files
//
// Promises (tests): the password never goes into a file or into an argument; a wrong password or a damaged file changes NOTHING on disk; the plain files are removed only after every
// encrypted file has been read back and found equal to its original; lost password = lost data (there is no recovery here, and the screen says so).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const LOCK_FILE = '.mglock';
export const ENC_SUFFIX = '.mgenc';
const MAGIC = Buffer.from('MGENC1');
const CHECK_TEXT = 'memorygrid-lock-ok';
export const DEFAULT_KDF = { N: 1 << 15, r: 8, p: 1 };
const MAX_FILE = 256 * 1024 * 1024;

export class WrongPassword extends Error {
  constructor() {
    super('wrong password (nothing was changed)');
    this.name = 'WrongPassword';
  }
}
export class Damaged extends Error {
  constructor(what) {
    super(`${what} is damaged or was changed: it is refused, nothing was changed`);
    this.name = 'Damaged';
  }
}

const b64 = (buf) => buf.toString('base64');

function deriveKey(password, kdf, salt) {
  if (typeof password !== 'string' || password.length === 0) throw new Error('a password is needed');
  return crypto.scryptSync(password.normalize('NFKC'), salt, 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * kdf.N * kdf.r });
}

function seal(key, plain, aad = Buffer.alloc(0)) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, iv, body, cipher.getAuthTag()]);
}

function open(key, sealed, aad = Buffer.alloc(0)) {
  if (sealed.length < MAGIC.length + 12 + 16 || !sealed.subarray(0, MAGIC.length).equals(MAGIC)) throw new Damaged('an encrypted file');
  const iv = sealed.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = sealed.subarray(sealed.length - 16);
  const body = sealed.subarray(MAGIC.length + 12, sealed.length - 16);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    // the tag did not match: a wrong key, a changed byte, a file that is not the one it says it is. Which of these is the caller's to say.
    throw new Damaged('an encrypted file');
  }
}

/** Every file under `dir`, as paths relative to it with `/`, not following links; the lock file and `.mgenc` files are not "files to lock". */
function walk(dir) {
  const out = [];
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) throw new Error(`${child} is a link: a locked folder holds only files and folders, not links`);
      if (e.isDirectory()) stack.push(child);
      else if (e.isFile() && child !== LOCK_FILE) out.push(child);
    }
  }
  return out.sort();
}

/** Is the path a place inside `dir` (no `..`, not absolute)? The index is authenticated, but the path is checked anyway before anything is written. */
function inside(rel) {
  return typeof rel === 'string' && rel !== '' && !path.isAbsolute(rel) && !rel.split(/[\\/]/).includes('..') && !rel.includes('\0');
}

/** `locked`: a lock file is there. `open`: it is not. */
export function lockState(dir) {
  return fs.existsSync(path.join(dir, LOCK_FILE)) ? 'locked' : 'open';
}

function readLock(dir) {
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(path.join(dir, LOCK_FILE), 'utf8'));
  } catch {
    throw new Damaged(LOCK_FILE);
  }
  if (doc.version !== 1 || !doc.kdf || typeof doc.check !== 'string' || typeof doc.index !== 'string' || typeof doc.kdf.salt !== 'string') throw new Damaged(LOCK_FILE);
  const { N, r, p } = doc.kdf;
  if (![N, r, p].every((n) => Number.isInteger(n) && n > 0) || N > 1 << 22 || r > 64 || p > 16) throw new Damaged(LOCK_FILE);
  return doc;
}

/** The key for this lock, once the password is known to be right. */
function keyFor(doc, password) {
  const key = deriveKey(password, doc.kdf, Buffer.from(doc.kdf.salt, 'base64'));
  let said;
  try {
    said = open(key, Buffer.from(doc.check, 'base64')).toString('utf8');
  } catch {
    throw new WrongPassword();
  }
  if (said !== CHECK_TEXT) throw new WrongPassword();
  return key;
}

/**
 * Locks every file under `dir`. The plain files go only when all the encrypted ones have been written and read back equal. A folder that is already locked is refused.
 * `kdf` is for tests (a cheap one); the default is the real cost. Returns what was locked.
 */
export function lockFolder({ dir, password, kdf = DEFAULT_KDF }) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`the folder ${dir} is not there`);
  if (lockState(dir) === 'locked') throw new Error(`${dir} is already locked (or a lock was not finished): unlock it first`);
  const files = walk(dir);
  if (files.length === 0) throw new Error(`${dir} has no file to lock`);
  const salt = crypto.randomBytes(16);
  const key = deriveKey(password, kdf, salt);
  const index = [];
  const written = [];
  try {
    for (const rel of files) {
      const full = path.join(dir, rel);
      const size = fs.statSync(full).size;
      if (size > MAX_FILE) throw new Error(`${rel} is larger than ${MAX_FILE} bytes: it is not locked`);
      const plain = fs.readFileSync(full);
      const id = crypto.randomBytes(12).toString('hex');
      const sealed = seal(key, plain, Buffer.from(id));
      const target = path.join(dir, `${id}${ENC_SUFFIX}`);
      fs.writeFileSync(target, sealed, { flag: 'wx' });
      written.push(target);
      if (!open(key, fs.readFileSync(target), Buffer.from(id)).equals(plain)) throw new Error(`${rel} did not read back equal: nothing was removed`);
      index.push({ id, path: rel, size });
    }
    writeLockFile(dir, key, salt, kdf, index);
  } catch (e) {
    for (const f of written) fs.rmSync(f, { force: true });
    fs.rmSync(path.join(dir, `${LOCK_FILE}.tmp`), { force: true });
    throw e;
  }
  // Only now do the plain files go, and the folders they leave empty.
  for (const { path: rel } of index) fs.rmSync(path.join(dir, rel), { force: true });
  pruneEmpty(dir);
  return { dir, files: index.length, bytes: index.reduce((n, f) => n + f.size, 0) };
}

function pruneEmpty(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const child = path.join(dir, e.name);
    pruneEmpty(child);
    if (fs.readdirSync(child).length === 0) fs.rmdirSync(child);
  }
}

/** What an unlock would put back, without writing anything: the list of paths, or a refusal (wrong password, damaged file). */
export function peekLock({ dir, password }) {
  const doc = readLock(dir);
  const key = keyFor(doc, password);
  let index;
  try {
    index = JSON.parse(open(key, Buffer.from(doc.index, 'base64'), Buffer.from('index')).toString('utf8'));
  } catch {
    throw new Damaged(LOCK_FILE);
  }
  if (!Array.isArray(index) || index.some((f) => !inside(f.path) || typeof f.id !== 'string' || !/^[0-9a-f]{24}$/.test(f.id))) throw new Damaged(LOCK_FILE);
  return { doc, key, index };
}

/**
 * Puts the files back. Every encrypted file is decrypted first; if one is wrong, or the password is, nothing is written. A plain file that is already there and equal is left; one that is
 * there and different stops the unlock (the person may have started to work in a half-locked folder: their file is not replaced).
 */
export function unlockFolder({ dir, password }) {
  const { key, index } = peekLock({ dir, password });
  const plain = index.map((f) => {
    const enc = path.join(dir, `${f.id}${ENC_SUFFIX}`);
    if (!fs.existsSync(enc)) throw new Damaged(`the file for ${f.path}`);
    return { ...f, enc, data: open(key, fs.readFileSync(enc), Buffer.from(f.id)) };
  });
  for (const f of plain) {
    const target = path.join(dir, f.path);
    if (fs.existsSync(target) && !fs.readFileSync(target).equals(f.data)) throw new Error(`${f.path} is already there and is not the locked one: it was not replaced, nothing was changed`);
  }
  for (const f of plain) {
    const target = path.join(dir, f.path);
    if (fs.existsSync(target)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, f.data, { flag: 'wx' });
  }
  for (const f of plain) fs.rmSync(f.enc, { force: true });
  fs.rmSync(path.join(dir, LOCK_FILE), { force: true });
  return { dir, files: plain.length, bytes: plain.reduce((n, f) => n + f.data.length, 0) };
}

// ---------------------------------------------------------------------------------------------------------------------------------------- the old `mg-domain` files

/** Reads a tar archive (ustar, pax and GNU long names) into [{ name, data }] for regular files. Only what `tar -czf` writes for a folder. */
export function readTar(buf) {
  const files = [];
  let at = 0;
  let longName = null;
  while (at + 512 <= buf.length) {
    const head = buf.subarray(at, at + 512);
    if (head.every((b) => b === 0)) break;
    const field = (from, len) => head.subarray(from, from + len).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(field(124, 12).trim() || '0', 8);
    const type = String.fromCharCode(head[156] || 0x30);
    const prefix = field(345, 155);
    let name = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    const body = buf.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') {
      longName = body.toString('utf8').replace(/\0.*$/s, '');
      continue;
    }
    if (type === 'x') {
      // pax: "<length> <key>=<value>\n" records; `path` names the next entry when the name is longer than a plain header holds (bsdtar on macOS writes this)
      for (const record of body.toString('utf8').split('\n')) {
        const m = /^\d+ path=(.*)$/.exec(record);
        if (m) longName = m[1];
      }
      continue;
    }
    if (type === 'g') continue; // global pax attributes: not a file
    if (longName) {
      name = longName;
      longName = null;
    }
    if ((type === '0' || type === '\0') && !path.basename(name).startsWith('._')) files.push({ name, data: Buffer.from(body) });
  }
  return files;
}

/**
 * Opens a file made by the old `mg-domain lock` (openssl AES-256-CBC, PBKDF2 100000 rounds, SHA-256, a tar.gz of the folder) and returns its files, so they can be locked the new way.
 * The archive holds `<domain>/<path>`; `strip` removes that first folder.
 */
export function readLegacy({ file, password, strip = true }) {
  const raw = fs.readFileSync(file);
  if (raw.length < 32 || raw.subarray(0, 8).toString('latin1') !== 'Salted__') throw new Damaged('this file (it is not an openssl "Salted__" file)');
  const salt = raw.subarray(8, 16);
  const material = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, 100000, 48, 'sha256');
  let tar;
  try {
    const decipher = crypto.createDecipheriv('aes-256-cbc', material.subarray(0, 32), material.subarray(32, 48));
    tar = zlib.gunzipSync(Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]));
  } catch {
    throw new WrongPassword(); // bad padding or not gzip: the password was wrong, or the file is not ours
  }
  return readTar(tar).map((f) => ({ name: strip ? f.name.split('/').slice(1).join('/') : f.name, data: f.data })).filter((f) => inside(f.name));
}

/** The lock file for an index of locked files: the key check and the index, both sealed. Written beside and renamed, so a lock file is either whole or not there. */
function writeLockFile(dir, key, salt, kdf, index) {
  const doc = {
    version: 1,
    kdf: { ...kdf, salt: b64(salt) },
    check: b64(seal(key, Buffer.from(CHECK_TEXT))),
    index: b64(seal(key, Buffer.from(JSON.stringify(index)), Buffer.from('index'))),
  };
  const tmp = path.join(dir, `${LOCK_FILE}.tmp`);
  fs.writeFileSync(tmp, `${JSON.stringify(doc)}\n`, { flag: 'wx' });
  fs.renameSync(tmp, path.join(dir, LOCK_FILE));
}

/**
 * Moves a file of the old `mg-domain lock` into a folder, locked the new way, WITHOUT the notes ever being written in the clear: they are decrypted in memory and sealed at once.
 * The old file is not touched. The password of the old file becomes the password of the lock (the person can change it by unlocking and locking again).
 */
export function importLegacy({ file, password, dir, kdf = DEFAULT_KDF }) {
  if (fs.existsSync(dir) && lockState(dir) === 'locked') throw new Error(`${dir} is already locked: unlock it first`);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0) throw new Error(`${dir} is not empty: choose an empty folder for the notes of the old file`);
  const entries = readLegacy({ file, password });
  if (entries.length === 0) throw new Error(`${file} holds no file`);
  fs.mkdirSync(dir, { recursive: true });
  const salt = crypto.randomBytes(16);
  const key = deriveKey(password, kdf, salt);
  const index = [];
  const written = [];
  try {
    for (const e of entries) {
      const id = crypto.randomBytes(12).toString('hex');
      const target = path.join(dir, `${id}${ENC_SUFFIX}`);
      fs.writeFileSync(target, seal(key, e.data, Buffer.from(id)), { flag: 'wx' });
      written.push(target);
      index.push({ id, path: e.name, size: e.data.length });
    }
    writeLockFile(dir, key, salt, kdf, index);
  } catch (err) {
    for (const f of written) fs.rmSync(f, { force: true });
    throw err;
  }
  return { dir, files: index.length, bytes: index.reduce((n, f) => n + f.size, 0) };
}
