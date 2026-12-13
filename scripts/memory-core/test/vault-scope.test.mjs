// plan: plans/ms-261117-memory-service-scope/plan.md (approved: APPROVE: build ms-261117-memory-service-scope)
//
// Which files of a vault the index holds, and the sliced build the shared service uses.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createBackend, listMarkdown } from '../tier0/index.mjs';

function vault(files, { git = false, ignore } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-scope-'));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  if (ignore) fs.writeFileSync(path.join(root, '.gitignore'), ignore);
  if (git) {
    execFileSync('git', ['-C', root, 'init', '-q']);
    execFileSync('git', ['-C', root, 'add', '-f', '--', 'tracked.md'], { stdio: 'ignore' });
  }
  return root;
}
const done = (root) => fs.rmSync(root, { recursive: true, force: true });

test('in a git vault the index holds tracked files and new unignored files, and nothing the repo ignores', () => {
  const root = vault(
    {
      'tracked.md': '# Tracked\n\nzebrafishtracked\n',
      'new-note.md': '# New\n\nzebrafishnew\n',
      '.venv/lib/pkg/README.md': '# Package\n\nzebrafishvenv\n',
      'extension-data/dump/readme.md': '# Dump\n\nzebrafishdata\n',
      'notes/deep/idea.md': '# Idea\n\nzebrafishdeep\n',
    },
    { git: true, ignore: '.venv/\nextension-data/\n' },
  );
  try {
    assert.deepEqual(listMarkdown(root), ['new-note.md', 'notes/deep/idea.md', 'tracked.md']);
  } finally { done(root); }
});

test('an ignored file never reaches the index, so a search cannot return it', async () => {
  const root = vault({ 'tracked.md': '# Tracked\n\nzebrafishtracked\n', 'vendored/doc.md': '# Vendored\n\nzebrafishvendored\n' }, { git: true, ignore: 'vendored/\n' });
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-scope-data-'));
  const b = createBackend({ vaultRoot: root, dataDir: data });
  try {
    b.reindex({ full: true });
    assert.deepEqual((await b.search('zebrafishtracked')).map((r) => r.path), ['tracked.md']);
    assert.deepEqual(await b.search('zebrafishvendored'), []);
    assert.equal(b.indexedFiles(), 1);
  } finally { await b.close(); done(root); done(data); }
});

test('a file that becomes ignored later leaves the index on the next reindex', async () => {
  const root = vault({ 'tracked.md': '# Tracked\n\nalpha\n', 'later.md': '# Later\n\nzebrafishlater\n' }, { git: true });
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-scope-data-'));
  const b = createBackend({ vaultRoot: root, dataDir: data });
  try {
    b.reindex();
    assert.equal((await b.search('zebrafishlater')).length, 1);
    fs.writeFileSync(path.join(root, '.gitignore'), 'later.md\n');
    const r = b.reindex();
    assert.equal(r.removed, 1);
    assert.deepEqual(await b.search('zebrafishlater'), []);
  } finally { await b.close(); done(root); done(data); }
});

test('a folder that is not a git repository is walked as before', () => {
  const root = vault({ 'a.md': '# A\n', 'sub/b.md': '# B\n', 'node_modules/x/c.md': '# C\n', '.venv/d.md': '# D\n' });
  try {
    assert.deepEqual(listMarkdown(root), ['.venv/d.md', 'a.md', 'sub/b.md']);
  } finally { done(root); }
});

test('a broken .git falls back to the walk instead of failing', () => {
  const root = vault({ 'a.md': '# A\n', 'sub/b.md': '# B\n' });
  fs.mkdirSync(path.join(root, '.git')); // looks like a repository but is not one
  try {
    assert.deepEqual(listMarkdown(root), ['a.md', 'sub/b.md']);
  } finally { done(root); }
});

test('the sliced build gives the same index as a plain reindex, drops deleted files, and lets the event loop run between slices', async () => {
  const files = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`n${String(i).padStart(2, '0')}.md`, `# Note ${i}\n\nuniqueword${i} body\n`]));
  const root = vault(files);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-scope-data-'));
  const b = createBackend({ vaultRoot: root, dataDir: data });
  try {
    let turned = false;
    setImmediate(() => { turned = true; });
    const slices = [];
    let clock = 0;
    const r = await b.reindexInSlices({ now: () => (clock += 100), onSlice: (s) => slices.push({ ...s, turned }) }); // every look at the clock is over budget: one chunk of 5 files per slice
    assert.equal(r.indexed, 25);
    // The vault is listed and passed again after the first pass, so the second pass repeats.
    assert.deepEqual(slices.map((s) => `${s.done}/${s.total}`), ['5/25', '10/25', '15/25', '20/25', '25/25', '5/25', '10/25', '15/25', '20/25', '25/25']);
    assert.equal(slices[0].turned, false, 'the first slice runs before the loop turns');
    assert.equal(slices[1].turned, true, 'the loop turned between slices, so other requests could be served');
    assert.equal(b.indexedFiles(), 25);
    assert.equal((await b.search('uniqueword7'))[0].path, 'n07.md');

    fs.rmSync(path.join(root, 'n07.md'));
    const again = await b.reindexInSlices();
    assert.equal(again.removed, 1);
    assert.equal(b.indexedFiles(), 24);
  } finally { await b.close(); done(root); done(data); }
});
