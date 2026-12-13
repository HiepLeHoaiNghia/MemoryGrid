// plan: plans/ms-261117-probe-flake/plan.md (approved: APPROVE: build ms-261117-probe-flake)
//
// The service's 60 second refresh used to call backend.reindex(), which holds the event loop for the whole pass (0.1 s with nothing
// changed, up to 3 s with many notes changed), so /health and searches stalled every minute. These tests pin the refresh to the
// sliced path, keep that path from waiting on git, bound a slice by time, and prove it indexes exactly what a plain reindex does.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createBackend, listMarkdown } from '../tier0/index.mjs';
import { refreshTick, startRefreshTimer, buildIndex, createIndexState } from '../mcp-server.mjs';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const rm = (...dirs) => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// plan: plans/ms-261128-time-dependent-tests/plan.md (Phase 4, approved: APPROVE: build ms-261128-time-dependent-tests)
// plan-exempt — plans/ms-261128-time-dependent-tests/plan.md Phase 4, approved: APPROVE: build ms-261128-time-dependent-tests.
/** Waits until `done()` is true, or until `ms` have passed (a wide limit: it only matters when the thing never happens). */
const waitFor = async (done, ms = 5000) => { const end = Date.now() + ms; while (!done() && Date.now() < end) await sleep(10); };

// --- the timer ---

test('refreshTick starts a refresh for a ready or failed index and leaves a running build or refresh alone', () => {
  for (const [phase, expected] of [['ready', true], ['failed', true], ['building', false], ['refreshing', false]]) {
    let started = 0;
    const got = refreshTick({ phase }, () => { started++; });
    assert.equal(got, expected, phase);
    assert.equal(started, expected ? 1 : 0, phase);
  }
});

function stubBackend(results) {
  const calls = { sliced: 0, reindex: 0 };
  return {
    calls,
    indexedFiles: () => 5,
    reindex() { calls.reindex++; throw new Error('the timer must not run the synchronous reindex'); },
    async reindexInSlices() { calls.sliced++; return results[Math.min(calls.sliced - 1, results.length - 1)]; },
  };
}

test('the timer refreshes through the sliced path and never through the synchronous reindex', async () => {
  const backend = stubBackend([{ indexed: 0, removed: 0, skipped: 5, duration_ms: 1 }]);
  const state = createIndexState();
  const timer = startRefreshTimer({ backend, state, everySeconds: 0.02, log: () => {} });
  try {
    await waitFor(() => backend.calls.sliced >= 2); // not a fixed sleep: a delayed timer on a busy machine made "refreshed 1 times" in the parallel suite
  } finally { clearInterval(timer); }
  assert.ok(backend.calls.sliced >= 2, `refreshed ${backend.calls.sliced} times`);
  assert.equal(backend.calls.reindex, 0);
  assert.equal(state.phase, 'ready');
});

test('a refresh that changed nothing is not logged, one that changed something is, and a zero interval means no timer', async () => {
  const logs = [];
  const idle = stubBackend([{ indexed: 0, removed: 0, skipped: 5, duration_ms: 1 }]);
  await buildIndex(idle, createIndexState(), (m) => logs.push(m), { logIdle: false });
  assert.deepEqual(logs, []);
  const busy = stubBackend([{ indexed: 2, removed: 0, skipped: 3, duration_ms: 1 }]);
  await buildIndex(busy, createIndexState(), (m) => logs.push(m), { logIdle: false });
  assert.equal(logs.length, 1);
  await buildIndex(idle, createIndexState(), (m) => logs.push(m)); // the first build always says what it did
  assert.equal(logs.length, 2);
  assert.equal(startRefreshTimer({ backend: idle, state: createIndexState(), everySeconds: 0, log: () => {} }), null);
});

// --- the event loop ---

/** A directory with a `git` that takes `seconds` to answer, put in front of PATH. */
function slowGit(seconds) {
  const dir = tmp('mg-slowgit-');
  fs.writeFileSync(path.join(dir, 'git'), `#!/bin/sh\nsleep ${seconds}\nprintf 'a.md\\0b.md\\0'\n`, { mode: 0o755 });
  return dir;
}

/** The longest stretch the event loop was blocked while `run` ran, from a 5 ms ticker. A tick after `run` returns records a block that ended with it. */
async function longestBlock(run) {
  let last = performance.now(); let worst = 0;
  const tick = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last - 5); last = now; }, 5);
  try { await run(); await sleep(30); } finally { clearInterval(tick); }
  return worst;
}

test('listing the vault with a slow git does not stop the event loop in the sliced refresh, but does in the synchronous listing', async () => {
  const bin = slowGit(0.8);
  const root = tmp('mg-slowvault-');
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, 'a.md'), '# A\n\nalpha\n');
  fs.writeFileSync(path.join(root, 'b.md'), '# B\n\nbeta\n');
  const data = tmp('mg-slowdata-');
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  const b = createBackend({ vaultRoot: root, dataDir: data, autoEmbed: false });
  try {
    await sleep(20);
    const sliced = await longestBlock(() => b.reindexInSlices());
    assert.ok(sliced < 300, `the sliced refresh blocked the loop for ${Math.round(sliced)} ms while git ran`);
    assert.equal(b.indexedFiles(), 2);
    const control = await longestBlock(async () => { listMarkdown(root); });
    assert.ok(control > 600, `control: the synchronous listing should block for about the git time, blocked ${Math.round(control)} ms`);
  } finally {
    process.env.PATH = oldPath;
    await b.close(); rm(bin, root, data);
  }
});

// --- the result is the same as a plain reindex ---

function repo(files) {
  const root = tmp('mg-repo-');
  execFileSync('git', ['init', '-q', root]);
  fs.writeFileSync(path.join(root, '.gitignore'), 'vendored/\n');
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  return root;
}
const note = (i, extra = '') => `# Note ${i}\n\nrefreshword${i} ${extra}\n`;
const baseFiles = () => ({
  ...Object.fromEntries(Array.from({ length: 45 }, (_, i) => [`${i % 3 ? 'deep/n' : 'n'}${String(i).padStart(2, '0')}.md`, note(i)])),
  'vendored/ignored.md': note(900), // ignored by .gitignore
  'plain.txt': 'not markdown',
  'huge.md': `# Huge\n\n${'w '.repeat(600_000)}`, // above the size limit: never indexed
});

/** What the index holds: path, size and the text, from the index file itself. */
function snapshot(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, 'index.sqlite'));
  try {
    const files = db.prepare('select path, size from files order by path').all();
    const docs = db.prepare('select path, title, body from docs order by path').all();
    return JSON.stringify({ files, docs });
  } finally { db.close(); }
}

async function fullAndSliced(root, mutate) {
  const slicedData = tmp('mg-sliced-'); const fullData = tmp('mg-full-');
  const sliced = createBackend({ vaultRoot: root, dataDir: slicedData, autoEmbed: false });
  try {
    await sliced.reindexInSlices({ onSlice: mutate });
    const full = createBackend({ vaultRoot: root, dataDir: fullData, autoEmbed: false });
    try { full.reindex({ full: true }); } finally { await full.close(); }
    return { sliced, slicedData, fullData };
  } catch (e) { await sliced.close(); throw e; }
}

test('the sliced refresh indexes exactly what a plain reindex does, for additions, edits, deletions and renames between runs', async () => {
  const root = repo(baseFiles());
  const data = tmp('mg-sliced-'); const fullData = tmp('mg-full-');
  const b = createBackend({ vaultRoot: root, dataDir: data, autoEmbed: false });
  try {
    await b.reindexInSlices();
    fs.writeFileSync(path.join(root, 'added.md'), note(1000, 'addedunique'));
    fs.writeFileSync(path.join(root, 'n00.md'), note(0, 'editedunique and more text so the size changes'));
    fs.rmSync(path.join(root, 'n03.md'));
    fs.renameSync(path.join(root, 'deep/n01.md'), path.join(root, 'deep/renamed01.md'));
    const r = await b.reindexInSlices();
    assert.equal(r.removed, 2, 'the deleted file and the old name of the renamed one');
    assert.ok(r.indexed >= 3, 'the added file, the edited file and the new name');
    const full = createBackend({ vaultRoot: root, dataDir: fullData, autoEmbed: false });
    try { full.reindex({ full: true }); } finally { await full.close(); }
    assert.equal(snapshot(data), snapshot(fullData));
    assert.equal((await b.search('addedunique'))[0].path, 'added.md');
    assert.equal((await b.search('editedunique'))[0].path, 'n00.md');
    const held = JSON.parse(snapshot(data)).files.map((f) => f.path);
    assert.ok(!held.includes('vendored/ignored.md') && !held.includes('plain.txt') && !held.includes('huge.md'), 'ignored, non-markdown and oversize files stay out');
  } finally { await b.close(); rm(root, data, fullData); }
});

test('files added, edited and deleted while the first pass runs are in the index when the refresh ends', async () => {
  const root = repo(baseFiles());
  let mutated = false;
  const mutate = () => {
    if (mutated) return;
    mutated = true; // the first slice has just been indexed
    fs.writeFileSync(path.join(root, 'during.md'), note(2000, 'duringunique'));
    const edited = path.join(root, 'n00.md'); // already indexed by the first slice: its old text is in the index
    fs.writeFileSync(edited, note(0, 'midflightedit with extra words'));
    const later = new Date(Date.now() + 10_000); fs.utimesSync(edited, later, later);
    fs.rmSync(path.join(root, 'deep/n44.md')); // not yet reached when it is deleted
  };
  const { sliced, slicedData, fullData } = await fullAndSliced(root, mutate);
  try {
    assert.equal(mutated, true);
    assert.equal(snapshot(slicedData), snapshot(fullData));
    assert.equal((await sliced.search('duringunique'))[0].path, 'during.md');
    assert.equal((await sliced.search('midflightedit'))[0].path, 'n00.md');
  } finally { await sliced.close(); rm(root, slicedData, fullData); }
});

// --- the slice is bounded by time ---

async function sliceSizes(now, count = 120) {
  const files = Object.fromEntries(Array.from({ length: count }, (_, i) => [`s${String(i).padStart(3, '0')}.md`, note(i)]));
  const root = repo(files);
  const data = tmp('mg-budget-');
  const b = createBackend({ vaultRoot: root, dataDir: data, autoEmbed: false });
  try {
    const dones = [];
    await b.reindexInSlices({ now, onSlice: ({ done, total }) => { if (total === count) dones.push(done); } });
    const firstPass = dones.slice(0, dones.indexOf(count) + 1);
    return firstPass.map((d, i, a) => d - (a[i - 1] ?? 0));
  } finally { await b.close(); rm(root, data); }
}

test('a slice works until its time budget is spent, in chunks of 5 files, whatever the number of files', async () => {
  let t = 0;
  // Every look at the clock is 10 ms later: the slice starts at 10, looks again at 20 and 30 (both under the 25 ms budget, counted from
  // the start) and stops at 40, so three chunks of 5 files make a slice of 15.
  const sizes = await sliceSizes(() => (t += 10));
  assert.deepEqual(sizes, Array(8).fill(15));
});

test('a slice that is already over budget after one chunk ends there, and a clock that never moves keeps the whole pass in one slice', async () => {
  let t = 0;
  assert.deepEqual((await sliceSizes(() => (t += 100))).slice(0, 4), [5, 5, 5, 5], 'over budget at once: one chunk per slice');
  assert.deepEqual(await sliceSizes(() => 0), [120], 'no time spent: nothing to give back');
});
