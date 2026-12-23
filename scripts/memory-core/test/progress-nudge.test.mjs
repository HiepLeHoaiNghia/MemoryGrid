// plan-exempt — plans/261209-progress-nudge/plan.md (Phase 1, threshold T220). living-docs-exempt — test of nudgeFor and nudgeText of scripts/memory-core/progress.mjs; every folder and vault here is a temporary one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addProgress, watchProject, nudgeFor, nudgeText } from '../progress.mjs';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-nudge-')));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
const HOUR = 3600 * 1000;
const touch = (file, atMs) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'x'); fs.utimesSync(file, atMs / 1000, atMs / 1000); };

/** A vault with a watched folder; the last line of `project` is two hours old, so a file touched now is "after" it and one touched three hours ago is not. */
function world({ lines = true } = {}) {
  const root = tmp();
  const folder = tmp();
  const now = Date.now();
  watchProject(root, 'game', folder);
  if (lines) addProgress(root, { project: 'game', status: 'note', text: 'last line', now: new Date(now - 2 * HOUR) });
  return { root, folder, now, done: () => { rm(root); rm(folder); } };
}

test('T220 a, b: a file newer than the last line makes the folder worth a nudge and names project and count; with no newer file there is nothing to record', () => {
  const w = world();
  try {
    touch(path.join(w.folder, 'old.ts'), w.now - 3 * HOUR);
    assert.equal(nudgeFor(w.root, w.folder), null, 'only an older file');
    touch(path.join(w.folder, 'src', 'new.ts'), w.now);
    touch(path.join(w.folder, 'src', 'new2.ts'), w.now - HOUR);
    const n = nudgeFor(w.root, path.join(w.folder, 'src'));
    assert.equal(n.project, 'game');
    assert.equal(n.changed, 2);
    assert.equal(n.partial, false);
    assert.equal(n.folder, w.folder);
    assert.match(nudgeText(n), /"game" \(2 since/);
  } finally { w.done(); }
});

// plan-exempt — plans/261223-progress-same-minute/plan.md
test('a file changed in the minute of the last line counts as recorded; one changed in the next minute does not', () => {
  const w = world({ lines: false });
  try {
    const at = new Date(2026, 0, 5, 10, 30, 20);
    addProgress(w.root, { project: 'game', status: 'note', text: 'recorded', now: at });
    touch(path.join(w.folder, 'a.ts'), at.getTime() - 2000);
    assert.equal(nudgeFor(w.root, w.folder), null, 'edited two seconds before the line was written');
    touch(path.join(w.folder, 'a.ts'), at.getTime() + 60_000);
    assert.equal(nudgeFor(w.root, w.folder).changed, 1);
  } finally { w.done(); }
});

test('T220 c, d: a working folder outside every watched folder, and a vault that watches nothing, give no nudge', () => {
  const w = world();
  const outside = tmp();
  const bare = tmp();
  try {
    touch(path.join(w.folder, 'new.ts'), w.now);
    touch(path.join(outside, 'new.ts'), w.now);
    assert.equal(nudgeFor(w.root, outside), null);
    assert.equal(nudgeFor(bare, w.folder), null, 'no .watch.json in that vault');
  } finally { w.done(); rm(outside); rm(bare); }
});

test('T220 e: a watched project with no line yet is nudged as soon as its folder holds a file', () => {
  const w = world({ lines: false });
  try {
    assert.equal(nudgeFor(w.root, w.folder), null, 'an empty folder has nothing to record');
    touch(path.join(w.folder, 'a.ts'), w.now - 5 * HOUR);
    assert.equal(nudgeFor(w.root, w.folder)?.project, 'game');
  } finally { w.done(); }
});

test('T220 f: a watched folder that was deleted gives no nudge and no error', () => {
  const w = world();
  try {
    touch(path.join(w.folder, 'new.ts'), w.now);
    rm(w.folder);
    assert.equal(nudgeFor(w.root, w.folder), null);
    assert.equal(nudgeFor(w.root, os.tmpdir()), null);
  } finally { rm(w.root); }
});

test('T220 g: a walk cut at its limit still nudges, and says the count is a lower bound', () => {
  const w = world();
  try {
    for (let i = 0; i < 12; i += 1) touch(path.join(w.folder, `f${i}.ts`), w.now);
    const n = nudgeFor(w.root, w.folder, { activity: { maxFiles: 3 } });
    assert.equal(n.partial, true);
    assert.ok(n.changed > 0);
    assert.match(nudgeText(n), /\(\d+\+ since/);
  } finally { w.done(); }
});

test('T220 text: the nudge is one short sentence group that names the tool and the project, asks for apply: true and one line', () => {
  const t = nudgeText({ project: 'tripplanner', changed: 7, partial: false });
  assert.ok(t.length <= 600, `${t.length} characters`);
  for (const part of ['mg_progress_add', 'project "tripplanner"', 'apply: true', 'one sentence']) assert.ok(t.includes(part), part);
});
