// living-docs-exempt — test of the watched folders and the summary order of scripts/memory-core/progress.mjs; every folder and vault here is a temporary one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addProgress, showProject, listProjects, briefText, watchProject, unwatchProject, readWatch, resolveProject, nudgeFor, hostName } from '../progress.mjs';

const at = (s) => new Date(s);
const NOW = at('2026-12-23T12:00:00');
const put = (file, when) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x\n');
  fs.utimesSync(file, when, when);
};

/** A temporary base with a vault and the named folders; removed when the test ends. */
function world(t, ...names) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-folders-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const mk = (name) => { const d = path.join(base, name); fs.mkdirSync(d, { recursive: true }); return d; };
  return { base, root: mk('vault'), ...Object.fromEntries(names.map((n) => [n, mk(n)])) };
}
const stored = (root) => JSON.parse(fs.readFileSync(path.join(root, 'progress', '.watch', `${hostName()}.json`), 'utf8'));
const heads = (brief) => brief.split('\n').slice(1).map((l) => /^- ([a-z0-9-]+)/.exec(l)?.[1]).filter(Boolean);

test('a project with two folders is found from both and from below each, a third folder by neither', (t) => {
  const w = world(t, 'backend', 'frontend/src', 'other');
  watchProject(w.root, 'shop', w.backend);
  watchProject(w.root, 'shop', path.join(w.base, 'frontend'));
  assert.equal(resolveProject(w.root, w.backend)?.project, 'shop');
  assert.equal(resolveProject(w.root, w['frontend/src'])?.folder, path.join(w.base, 'frontend'));
  assert.equal(resolveProject(w.root, w.other), null);
});

test('watch adds, keeps a folder once, stores one folder as a string and several as a list, and refuses a folder another project holds', (t) => {
  const w = world(t, 'a', 'b');
  watchProject(w.root, 'game', w.a);
  watchProject(w.root, 'game', w.a);
  assert.deepEqual(stored(w.root), { game: w.a }, 'one folder keeps the shape older versions read');
  assert.deepEqual(watchProject(w.root, 'game', w.b).folders, [w.a, w.b]);
  assert.deepEqual(stored(w.root), { game: [w.a, w.b] });
  assert.throws(() => watchProject(w.root, 'other', w.b), /"game"/);
  assert.deepEqual(stored(w.root), { game: [w.a, w.b] }, 'a refused call writes nothing');
});

test('remove takes out one folder, also one that is gone from the disk, or all of them; the old shared file is read and does not come back', (t) => {
  const w = world(t, 'a', 'b', 'c', 'vault/progress');
  fs.writeFileSync(path.join(w.root, 'progress', '.watch.json'), JSON.stringify({ game: w.a }));
  watchProject(w.root, 'game', w.b);
  watchProject(w.root, 'game', w.c);
  assert.deepEqual(readWatch(w.root).game, [w.a, w.b, w.c], 'the folder of the old file is kept when one is added');
  fs.rmSync(w.b, { recursive: true });
  assert.deepEqual(unwatchProject(w.root, 'game', { folder: w.b }).folders, [w.a, w.c]);
  assert.deepEqual(unwatchProject(w.root, 'game', { folder: w.a }).folders, [w.c]);
  assert.deepEqual(readWatch(w.root).game, [w.c]);
  assert.throws(() => unwatchProject(w.root, 'game', { folder: w.a }), /not a watched folder/);
  assert.equal(unwatchProject(w.root, 'game', { folder: w.c }).removed, true);
  assert.deepEqual(readWatch(w.root), {}, 'the last folder removed: nothing of the old file shows again');
  watchProject(w.root, 'game', w.a);
  watchProject(w.root, 'game', w.c);
  assert.equal(unwatchProject(w.root, 'game').removed, true);
  assert.deepEqual(readWatch(w.root), {});
});

test('changes are added up, a nested folder counts once, a missing folder is named and hides nothing, and the project keeps the limits of one walk', (t) => {
  const w = world(t, 'a/sub', 'a/.worktrees/x', 'b', 'gone');
  const a = path.join(w.base, 'a');
  const after = at('2026-12-23T11:00:00');
  addProgress(w.root, { project: 'game', status: 'note', text: 'line', now: at('2026-12-23T10:00:00') });
  for (const d of [a, w['a/sub'], w['a/.worktrees/x'], w.b, w.gone]) watchProject(w.root, 'game', d);
  for (const f of [path.join(a, '1'), path.join(a, 'sub', '2'), path.join(a, '.worktrees', 'x', '3'), path.join(w.b, '4')]) put(f, after);
  fs.rmSync(w.gone, { recursive: true });
  const r = showProject(w.root, 'game', { now: NOW });
  assert.equal(r.activity.changed, 4, 'sub is inside a (once); .worktrees/x is skipped by the walk of a, so it is walked by itself');
  assert.equal(r.activity.newest, '2026-12-23 11:00');
  assert.ok(r.activity_note.includes(`mg progress watch game "${w.gone}" --remove --root "${w.root}"`), r.activity_note);
  const cut = showProject(w.root, 'game', { now: NOW, activity: { maxFiles: 2 } });
  assert.equal(cut.activity.partial, true);
  assert.ok(cut.activity.changed <= 2, `${cut.activity.changed} files for a limit of 2 over all folders`);
});

test('a large folder does not use up the limits of the folders after it', (t) => {
  const w = world(t, 'large', 'small');
  addProgress(w.root, { project: 'game', status: 'note', text: 'line', now: at('2026-12-23T10:00:00') });
  watchProject(w.root, 'game', w.large);
  watchProject(w.root, 'game', w.small);
  for (let i = 0; i < 50; i += 1) put(path.join(w.large, `old${i}`), at('2026-12-23T09:00:00'));
  put(path.join(w.small, 'new'), at('2026-12-23T11:00:00'));
  const { activity } = showProject(w.root, 'game', { now: NOW, activity: { maxFiles: 20 } });
  assert.deepEqual([activity.changed, activity.partial], [1, true]);
});

/** The case that started the plan: `shop` written today, two games silent for 10 days, and enough text that not every project fits. */
function live(t) {
  const w = world(t, 'shop-backend', 'shop-frontend', 'clinic-api', 'outside');
  const line = (project, when) => addProgress(w.root, { project, status: 'note', text: `${project} ${'x'.repeat(270)}`, now: at(when) });
  line('old-chess', '2026-12-12T19:05:00');
  line('old-poker', '2026-12-12T19:05:00');
  line('thesis', '2026-12-18T09:54:00');
  line('house', '2026-12-22T23:22:00');
  line('shop', '2026-12-23T09:19:00');
  watchProject(w.root, 'shop', w['shop-backend']);
  watchProject(w.root, 'shop', w['shop-frontend']);
  return w;
}

test('this folder first, then the live projects newest first, then watched ones with no line, then the stale ones', (t) => {
  const w = live(t);
  const front = briefText(w.root, { now: NOW, cwd: w['shop-frontend'] });
  assert.match(front.split('\n')[1], /^- shop \(this folder\)/);
  assert.deepEqual(heads(briefText(w.root, { now: NOW, cwd: w.outside, cap: 1e6 })), ['shop', 'house', 'thesis', 'old-chess', 'old-poker']);
  assert.equal(heads(briefText(w.root, { now: NOW }))[0], 'shop', 'a session outside every folder still sees the live project');
  watchProject(w.root, 'clinic', w['clinic-api']);
  assert.deepEqual(heads(briefText(w.root, { now: NOW, cap: 1e6 })), ['shop', 'house', 'thesis', 'clinic', 'old-chess', 'old-poker']);
  assert.match(briefText(w.root, { now: NOW, cwd: w['clinic-api'] }).split('\n')[1], /^- clinic \(this folder\): nothing recorded yet/);
});

test('the summary walks at most one project it does not print, and all walks share one budget', (t) => {
  const w = world(t, ...Array.from({ length: 12 }, (_, i) => `p${i}`));
  for (let i = 0; i < 12; i += 1) {
    addProgress(w.root, { project: `p${i}`, status: 'note', text: 'x'.repeat(280), now: at('2026-12-23T10:00:00') });
    put(path.join(w[`p${i}`], 'f'), at('2026-12-23T11:00:00'));
    watchProject(w.root, `p${i}`, w[`p${i}`]);
  }
  const real = fs.readdirSync;
  const walked = new Set();
  t.mock.method(fs, 'readdirSync', (dir, ...rest) => { if (/^p\d+$/.test(path.basename(String(dir))) && path.dirname(String(dir)) === w.base) walked.add(path.basename(String(dir))); return real(dir, ...rest); });
  const printed = heads(briefText(w.root, { now: NOW }));
  assert.ok(printed.length < 12, 'precondition: the cap cuts this summary');
  assert.ok(walked.size <= printed.length + 1, `${walked.size} walked for ${printed.length} printed`);

  walked.clear();
  let ms = 0;
  const text = briefText(w.root, { now: NOW, cap: 1e6, activity: { clock: () => (ms += 40) } });
  assert.equal(heads(text).length, 12, 'the lines are all printed');
  assert.ok(walked.size > 0 && walked.size < 12, `the budget of the summary ends the walks, not the lines (${walked.size} walked)`);
});

test('the question at the end of a turn counts only the folder the session is in', (t) => {
  const w = world(t, 'backend', 'frontend');
  addProgress(w.root, { project: 'shop', status: 'note', text: 'line', now: at('2026-12-23T10:00:00') });
  watchProject(w.root, 'shop', w.backend);
  watchProject(w.root, 'shop', w.frontend);
  put(path.join(w.backend, 'a.kt'), at('2026-12-23T11:00:00'));
  assert.equal(nudgeFor(w.root, w.frontend), null, 'another session works in the backend');
  assert.equal(nudgeFor(w.root, w.backend)?.changed, 1);
});

test('list keeps its order, and activity.folder stays a string beside activity.folders', (t) => {
  const w = live(t);
  assert.deepEqual(listProjects(w.root, { now: NOW }).map((r) => r.project), ['old-chess', 'old-poker', 'thesis', 'house', 'shop']);
  const { activity } = showProject(w.root, 'shop', { now: NOW });
  assert.equal(typeof activity.folder, 'string');
  assert.deepEqual(activity.folders, [w['shop-backend'], w['shop-frontend']]);
});

test('a project watched in one vault and written in another keeps its folders, whichever vault is read first', (t) => {
  const w = world(t, 'second', 'work', 'more');
  watchProject(w.root, 'game', w.work);
  watchProject(w.second, 'game', w.more);
  addProgress(w.second, { project: 'game', status: 'note', text: 'line', now: at('2026-12-23T10:00:00') });
  for (const d of [w.work, w.more]) put(path.join(d, 'f'), at('2026-12-23T11:00:00'));
  const roots = [{ name: 'one', root: w.root }, { name: 'two', root: w.second }];
  for (const order of [roots, [...roots].reverse()]) {
    const [row, ...rest] = listProjects(order, { now: NOW });
    assert.equal(rest.length, 0);
    assert.deepEqual([row.project, row.vault, row.entries, row.activity.changed], ['game', 'two', 1, 2]);
    assert.match(briefText(order, { now: NOW, cwd: w.work }), /game \(this folder\).*2 files changed/);
  }
});

test('a project named like a property every object has is an ordinary project', (t) => {
  const w = world(t, 'work');
  addProgress(w.root, { project: 'constructor', status: 'note', text: 'line', now: at('2026-12-23T10:00:00') });
  assert.deepEqual(listProjects(w.root, { now: NOW }).map((r) => r.project), ['constructor']);
  assert.equal(unwatchProject(w.root, 'constructor').removed, false);
  assert.deepEqual(watchProject(w.root, 'constructor', w.work).folders, [w.work]);
  assert.equal(resolveProject(w.root, w.work)?.project, 'constructor');
});
