// plan-exempt — plans/261209-progress-auto/plan.md (Phase 1, thresholds T170 and T171). living-docs-exempt — test of the folder activity of scripts/memory-core/progress.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addProgress, showProject, listProjects, briefText, watchProject, unwatchProject, readWatch, activityOf } from '../progress.mjs';

const at = (s) => new Date(s);
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-watch-')));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
const put = (file, when) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x\n');
  if (when) fs.utimesSync(file, when, when);
};
const NOW = at('2026-12-09T10:00:00');

test('T170 a: files changed after the last line are counted, and a new line brings the count back to zero', () => {
  const root = tmp();
  const dir = tmp();
  try {
    for (const n of ['a', 'b', 'c']) put(path.join(dir, `new-${n}.txt`), at('2026-12-08T12:00:00'));
    for (const n of ['a', 'b']) put(path.join(dir, `old-${n}.txt`), at('2026-12-08T09:00:00'));
    addProgress(root, { project: 'game', status: 'in-progress', text: 'first', now: at('2026-12-08T10:00:00') });
    watchProject(root, 'game', dir);
    const r = showProject(root, 'game', { now: NOW });
    assert.equal(r.activity.changed, 3);
    assert.equal(r.unlogged, true);
    assert.equal(r.activity.partial, false);
    assert.equal(r.activity.newest, '2026-12-08 12:00');
    addProgress(root, { project: 'game', status: 'note', text: 'second', now: at('2026-12-08T13:00:00') });
    const after = showProject(root, 'game', { now: NOW });
    assert.equal(after.activity.changed, 0);
    assert.equal(after.unlogged, false);
  } finally { rm(root); rm(dir); }
});

test('T170 b: node_modules, .git, dist, hidden names and the progress folder of the vault are not counted', () => {
  const base = tmp();
  try {
    const root = path.join(base, 'vault');
    fs.mkdirSync(root);
    addProgress(root, { project: 'game', status: 'note', text: 'first', now: at('2026-12-08T10:00:00') });
    const fresh = at('2026-12-08T12:00:00');
    for (const rel of ['node_modules/p/x.js', '.git/objects/y', 'dist/z.js', 'build/z.js', '.hidden/a.txt', '.dotfile', 'vault/progress/other.md', 'target/t.o', '__pycache__/p.pyc']) put(path.join(base, rel), fresh);
    watchProject(root, 'game', base);
    assert.equal(showProject(root, 'game', { now: NOW }).activity.changed, 0, 'only skipped places changed');
    put(path.join(base, 'src', 'main.ts'), fresh);
    assert.equal(showProject(root, 'game', { now: NOW }).activity.changed, 1);
  } finally { rm(base); }
});

test('T170 c: a watched folder that is gone is not an error: no activity, and the reason', () => {
  const root = tmp();
  const dir = tmp();
  try {
    addProgress(root, { project: 'game', status: 'note', text: 'first', now: at('2026-12-08T10:00:00') });
    watchProject(root, 'game', dir);
    rm(dir);
    const r = showProject(root, 'game', { now: NOW });
    assert.equal(r.activity, null);
    assert.match(r.activity_note, /not there/);
    assert.equal(r.unlogged, false);
    assert.ok(listProjects(root, { now: NOW }).length === 1);
  } finally { rm(root); rm(dir); }
});

test('T170 d: a folder of 25,000 files is cut at the limit (partial), not waited for; the time is measured', () => {
  const dir = tmp();
  try {
    for (let d = 0; d < 25; d += 1) {
      const sub = path.join(dir, `d${d}`);
      fs.mkdirSync(sub);
      for (let i = 0; i < 1000; i += 1) fs.writeFileSync(path.join(sub, `f${i}.txt`), '');
    }
    const t0 = performance.now();
    const a = activityOf(dir, 0);
    const ms = performance.now() - t0;
    console.log(`  walk of 25,000 files cut at the limit: ${ms.toFixed(0)} ms, scanned ${a.scanned}, partial ${a.partial}`);
    assert.equal(a.partial, true);
    assert.ok(ms < 1500, `took ${ms} ms`);
    const slow = activityOf(dir, 0, { clock: ((t) => () => (t += 100))(0) });
    assert.equal(slow.partial, true, 'the time budget cuts it too');
    assert.ok(slow.scanned <= 4, `a 300 ms budget with a clock that moves 100 ms a call stops after a few files (${slow.scanned})`);
  } finally { rm(dir); }
});

test('T170 e: a project that is not watched answers exactly as before: no activity key at all', () => {
  const root = tmp();
  try {
    addProgress(root, { project: 'game', status: 'note', text: 'first', now: at('2026-12-08T10:00:00') });
    const r = showProject(root, 'game', { now: NOW });
    assert.equal('activity' in r, false);
    assert.equal('unlogged' in r, false);
    assert.equal('activity' in listProjects(root, { now: NOW })[0], false);
    assert.doesNotMatch(briefText(root, { now: NOW }), /changed since/);
  } finally { rm(root); }
});

test('T170 f: watch refuses a bad project name, a folder that is not there, a file, a relative path; unwatch removes it and never touches the log', () => {
  const root = tmp();
  const dir = tmp();
  try {
    const file = path.join(dir, 'a.txt');
    put(file);
    for (const [p, f] of [['../x', dir], ['A', dir], ['game', path.join(dir, 'nope')], ['game', file], ['game', 'relative/dir'], ['game', ''], ['game', undefined]]) {
      assert.throws(() => watchProject(root, p, f), Error, `${p} ${f}`);
    }
    assert.deepEqual(readWatch(root), {});
    assert.equal(fs.existsSync(path.join(root, 'progress', '.watch.json')), false, 'a refused call writes nothing');
    watchProject(root, 'game', dir);
    addProgress(root, { project: 'game', status: 'note', text: 'kept', now: at('2026-12-08T10:00:00') });
    assert.equal(unwatchProject(root, 'game').removed, true);
    assert.equal(unwatchProject(root, 'game').removed, false);
    assert.equal(showProject(root, 'game', { now: NOW }).entries, 1, 'the line is still there');
    assert.equal('activity' in showProject(root, 'game', { now: NOW }), false);
  } finally { rm(root); rm(dir); }
});

test('T170 g: a watched project with no line yet shows in the list and the brief, first, with what changed', () => {
  const root = tmp();
  const dir = tmp();
  try {
    for (const n of ['a', 'b', 'c']) put(path.join(dir, `${n}.txt`), at('2026-12-08T12:00:00'));
    addProgress(root, { project: 'quiet', status: 'note', text: 'fine', now: at('2026-12-09T09:00:00') });
    watchProject(root, 'game', dir);
    const rows = listProjects(root, { now: NOW });
    assert.deepEqual(rows.map((r) => r.project), ['game', 'quiet'], 'the one that needs a look is first');
    assert.equal(rows[0].entries, 0);
    assert.equal(rows[0].last, null);
    assert.equal(rows[0].unlogged, true);
    const brief = briefText(root, { now: NOW });
    assert.match(brief, /- game: nothing recorded yet \| 3 files changed since you began watching \(newest 2026-12-08 12:00\): record what they mean with mg_progress_add/);
    assert.deepEqual(showProject(root, 'game', { now: NOW }).activity.changed, 3);
  } finally { rm(root); rm(dir); }
});

// plan-exempt — plans/261209-prepush-light/plan.md (Phase 1, T184): the first bounds here (50 ms and 100 ms) failed once, under a machine load of 27, and made the whole memory_core group run again (the hook retries a red group). A bound that a busy machine can break is not a test of the code, so the bounds are 1 s; the exact figures are still printed and are written in plans/261209-progress-auto/reports/measure.md.
test('T171 runtime cost: the real game folder is walked well inside a second, the brief of five projects with activity stays under its cap, and watching adds no second to a list (the figures are printed)', () => {
  const game = path.join(os.homedir(), 'projects', 'tripplanner');
  if (fs.existsSync(game)) {
    const t0 = performance.now();
    const a = activityOf(game, 0);
    const ms = performance.now() - t0;
    console.log(`  real folder ${game}: ${a.scanned} files in ${ms.toFixed(1)} ms`);
    assert.ok(ms < 1000, `took ${ms} ms`);
  }
  const root = tmp();
  const dir = tmp();
  try {
    for (let i = 0; i < 1000; i += 1) put(path.join(dir, `p${i % 5}`, `s${i % 25}`, `f${i}.txt`), at('2026-12-08T12:00:00'));
    for (let p = 0; p < 5; p += 1) {
      addProgress(root, { project: `proj-${p}`, status: 'in-progress', text: 'x'.repeat(120), now: at('2026-12-08T10:00:00') });
    }
    const t1 = performance.now();
    listProjects(root, { now: NOW });
    const plain = performance.now() - t1;
    for (let p = 0; p < 5; p += 1) watchProject(root, `proj-${p}`, path.join(dir, `p${p}`));
    const t2 = performance.now();
    const rows = listProjects(root, { now: NOW });
    const watched = performance.now() - t2;
    console.log(`  list of 5 projects: ${plain.toFixed(1)} ms unwatched, ${watched.toFixed(1)} ms with 5 watched folders of 200 files each`);
    assert.ok(watched - plain < 1000, `watching added ${(watched - plain).toFixed(1)} ms`);
    assert.ok(rows.every((r) => r.activity.changed === 200));
    const brief = briefText(root, { now: NOW });
    console.log(`  brief of 5 projects with activity: ${brief.length} characters`);
    assert.ok(brief.length <= 1500 + 60, `${brief.length} characters`);
  } finally { rm(root); rm(dir); }
});
