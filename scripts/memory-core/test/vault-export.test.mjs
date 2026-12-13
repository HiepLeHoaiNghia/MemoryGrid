// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T68); living-docs-exempt — test of scripts/memory-core/vault-export.mjs
//
// A copy of a vault for a person who does not use a cloud folder: only the notes go in, byte for byte, and the vault itself is not changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { exportMarkdown, zipBytes, defaultZipPath } from '../vault-export.mjs';

const tmp = (prefix) => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), `${prefix}-`));
const put = (root, rel, data) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), data);
};
const done = (...dirs) => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
const vault = (root) => ({ name: 'work', path: root, include: [], exclude: [], respectGitignore: true });

/** Reads a zip by its central directory (the way unzip does), so the test does not trust the writer's own idea of the layout. */
function readZip(bytes) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, 'an end-of-directory record');
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  const out = {};
  for (let i = 0; i < count; i += 1) {
    assert.equal(bytes.readUInt32LE(at), 0x02014b50);
    const method = bytes.readUInt16LE(at + 10);
    const crc = bytes.readUInt32LE(at + 16);
    const size = bytes.readUInt32LE(at + 20);
    const nameLen = bytes.readUInt16LE(at + 28);
    const extra = bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    const dataAt = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const body = bytes.subarray(dataAt, dataAt + size);
    const data = method === 8 ? zlib.inflateRawSync(body) : body;
    assert.equal(zlib.crc32(data) >>> 0, crc, `crc of ${name}`);
    out[name] = data;
    at += 46 + nameLen + extra;
  }
  return out;
}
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

test('only the notes go in, byte for byte; images, PDFs, other folders of tools and the index stay out; the vault is not changed', () => {
  const root = tmp('vex'), out = tmp('vex-out');
  try {
    put(root, 'one.md', '# Một ghi chú tiếng Việt\n\nđường dẫn có dấu\n');
    put(root, 'ideas/two.md', '# Two\n'.repeat(500));
    put(root, 'Tên thư mục/ba.md', '# Ba\n');
    put(root, 'photo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
    put(root, 'paper.pdf', '%PDF-1.4 not a note');
    put(root, '.git/config', '[core]');
    put(root, 'node_modules/pkg/readme.md', '# not mine');
    put(root, 'index.sqlite', 'vector index');
    const before = tree(root);
    const result = exportMarkdown(vault(root), path.join(out, 'copy.zip'));
    const zip = readZip(fs.readFileSync(result.file));
    assert.deepEqual(Object.keys(zip).sort(), ['work/Tên thư mục/ba.md', 'work/ideas/two.md', 'work/one.md']);
    assert.equal(zip['work/one.md'].toString('utf8'), '# Một ghi chú tiếng Việt\n\nđường dẫn có dấu\n');
    assert.equal(zip['work/ideas/two.md'].toString('utf8'), '# Two\n'.repeat(500));
    assert.equal(result.files, 3);
    assert.equal(tree(root), before, 'the vault is as it was');
  } finally { done(root, out); }
});

test('what the vault says it leaves out stays out: include, exclude, and what .gitignore hides in a git folder', () => {
  const root = tmp('vex'), out = tmp('vex-out');
  try {
    put(root, 'keep/a.md', '# a');
    put(root, 'keep/old/b.md', '# b');
    put(root, 'other/c.md', '# c');
    const scoped = { ...vault(root), include: ['keep/'], exclude: ['keep/old/'] };
    assert.deepEqual(Object.keys(readZip(fs.readFileSync(exportMarkdown(scoped, path.join(out, 's.zip')).file))), ['work/keep/a.md']);
  } finally { done(root, out); }
});

test('a copy never replaces a file and never lands inside the vault it copies', () => {
  const root = tmp('vex'), out = tmp('vex-out');
  try {
    put(root, 'a.md', '# a');
    const there = path.join(out, 'taken.zip');
    fs.writeFileSync(there, 'something of mine');
    assert.throws(() => exportMarkdown(vault(root), there), /already exists/);
    assert.equal(fs.readFileSync(there, 'utf8'), 'something of mine');
    assert.throws(() => exportMarkdown(vault(root), path.join(root, 'inside.zip')), /inside the vault/);
    assert.throws(() => exportMarkdown({ ...vault(root), path: path.join(root, 'ghost') }, path.join(out, 'x.zip')), /not there/);
  } finally { done(root, out); }
});

test('in a git folder what .gitignore hides stays out of the copy', () => {
  const root = tmp('vex'), out = tmp('vex-out');
  try {
    execFileSync('git', ['init', '-q', root]);
    put(root, '.gitignore', 'private/\n');
    put(root, 'public.md', '# public');
    put(root, 'private/secret.md', '# secret');
    assert.deepEqual(Object.keys(readZip(fs.readFileSync(exportMarkdown(vault(root), path.join(out, 'g.zip')).file))), ['work/public.md']);
  } finally { done(root, out); }
});

test('a zip tool that is not ours reads the copy and finds nothing wrong (skipped where there is no unzip)', (t) => {
  const found = spawnSync('unzip', ['-v'], { stdio: 'ignore' });
  if (found.error) return t.skip('no unzip on this machine');
  const root = tmp('vex'), out = tmp('vex-out');
  try {
    put(root, 'a.md', '# a\n'.repeat(200));
    put(root, 'sub/b.md', '# Tiếng Việt');
    const { file } = exportMarkdown(vault(root), path.join(out, 'u.zip'));
    const checked = spawnSync('unzip', ['-tq', file], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  } finally { done(root, out); }
});

test('the zip writer: an empty list and a note that does not compress both read back, and too many notes are refused', () => {
  assert.deepEqual(readZip(zipBytes([])), {});
  const tiny = readZip(zipBytes([{ name: 'a.md', data: Buffer.from('#'), mtime: new Date() }]));
  assert.equal(tiny['a.md'].toString(), '#');
  assert.throws(() => zipBytes(new Array(0x10000).fill({ name: 'x', data: Buffer.alloc(0), mtime: new Date() })), /zip64/);
});

test('the default copy goes to Downloads with the vault name and the day', () => {
  assert.equal(defaultZipPath('work', new Date('2026-12-06T10:00:00Z'), '/Users/a'), '/Users/a/Downloads/work-notes-20261206.zip');
});
