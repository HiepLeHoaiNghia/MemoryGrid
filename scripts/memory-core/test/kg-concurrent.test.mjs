// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, A1): facts written by several processes at once must all survive.
// living-docs-exempt — test of scripts/memory-core/tier0/capture-kg.mjs, no docs/features doc tracks it.
//
// Measured 2026-12-01 before the lock: 3 processes x 25 facts on one subject left 35 rows of 75. An agent host starts one server per session,
// so several servers on one vault is the normal case, not a corner.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MODULE = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'tier0', 'capture-kg.mjs')).href;

const WORKER = `
import { createCaptureKg } from ${JSON.stringify(MODULE)};
const [root, tag, n, mode] = process.argv.slice(1);
const kg = createCaptureKg({ root, reindexPaths: () => {} });
for (let i = 0; i < Number(n); i++) {
  kg.kgAdd({ subject: 'Race', predicate: 'p' + tag + i, object: 'o' });
  if (mode === 'invalidate' && i % 2 === 0) kg.kgInvalidate({ subject: 'Race', predicate: 'p' + tag + i, object: 'o', ended: '2026-12-01' });
}
`;

function runWorkers(root, tags, n, mode = 'add') {
  return Promise.all(tags.map((tag) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', WORKER, root, tag, String(n), mode], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker ${tag} exited ${code}: ${err.slice(0, 300)}`))));
  })));
}

const rowsOf = (root) => {
  const dir = path.join(root, 'kg');
  const files = fs.readdirSync(dir);
  assert.deepEqual(files.filter((f) => !f.endsWith('.md')), [], 'no lock or temporary file is left behind');
  const text = fs.readFileSync(path.join(dir, files[0]), 'utf8');
  return text.split('\n').filter((l) => /^\| p[a-d]\d+ /.test(l));
};

test('3 processes adding 25 facts each to one subject keep all 75', async () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'kg-race-'));
  await runWorkers(root, ['a', 'b', 'c'], 25);
  assert.equal(rowsOf(root).length, 75);
});

test('adds and invalidations from different processes do not undo each other', async () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'kg-race-'));
  await runWorkers(root, ['a', 'b', 'c', 'd'], 12, 'invalidate');
  const rows = rowsOf(root);
  assert.equal(rows.length, 48, 'every fact is there');
  const ended = rows.filter((l) => l.includes('2026-12-01')).length;
  assert.equal(ended, 24, 'every second fact of every process was ended, none of the endings was lost');
});

test('a lock left by a dead process is taken over', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'kg-stale-'));
  fs.mkdirSync(path.join(root, 'kg'));
  const probe = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', `
    import fs from 'node:fs'; import path from 'node:path';
    import { createCaptureKg } from ${JSON.stringify(MODULE)};
    const root = process.argv[1];
    const kg = createCaptureKg({ root, reindexPaths: () => {} });
    const file = kg.kgAdd({ subject: 'Dead', predicate: 'p', object: 'o' }).path;
    const lock = path.join(root, file) + '.lock';
    fs.mkdirSync(lock);
    const old = new Date(Date.now() - 120000);
    fs.utimesSync(lock, old, old);
    kg.kgAdd({ subject: 'Dead', predicate: 'q', object: 'o' });
    if (fs.existsSync(lock)) { console.error('stale lock was not taken over'); process.exit(1); }
  `, root], { stdio: ['ignore', 'ignore', 'pipe'] });
  return new Promise((resolve, reject) => probe.on('exit', (c) => (c === 0 ? resolve() : reject(new Error('stale lock handling failed')))));
});
