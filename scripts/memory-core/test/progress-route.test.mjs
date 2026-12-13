// plan-exempt — plans/261209-progress-route/plan.md (Phase 1, thresholds T190 and T191). living-docs-exempt — test of the project resolver and the name guard of scripts/memory-core/progress.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addProgress, watchProject, resolveProject, knownProjects, similarProject, watchedProjects } from '../progress.mjs';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-route-')));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
const mk = (...parts) => { const p = path.join(...parts); fs.mkdirSync(p, { recursive: true }); return p; };
process.env.MG_PROGRESS_HOST = 'testhost'; // plan-exempt — plans/261210-progress-writers/plan.md (Phase 2, T260): a fixed machine name, so the files this test expects have fixed names
/** Every file under progress/, relative to it and sorted: `tripplanner/testhost.md`, `.watch/testhost.json`. */
const files = (root) => {
  const base = path.join(root, 'progress');
  const out = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else out.push(path.relative(base, p)); } };
  if (fs.existsSync(base)) walk(base);
  return out.sort();
};
const note = { status: 'note', text: 'x' };

test('T190 a, b, c: the watched folder that holds the working folder names the project; the longest one wins when they nest; a folder that only starts with the same letters does not match', () => {
  const root = tmp();
  const base = tmp();
  try {
    const a = mk(base, 'a');
    const b = mk(base, 'a', 'b');
    const ab = mk(base, 'ab');
    watchProject(root, 'outer', a);
    watchProject(root, 'inner', b);
    assert.equal(resolveProject(root, mk(a, 'x'))?.project, 'outer');
    assert.equal(resolveProject(root, a)?.project, 'outer', 'the folder itself');
    assert.equal(resolveProject(root, mk(b, 'c', 'd'))?.project, 'inner', 'the nested one is the more specific');
    assert.equal(resolveProject(root, ab), null, '/ab is not inside /a');
    assert.equal(resolveProject(root, base), null, 'the parent of a watched folder is not inside it');
  } finally { rm(root); rm(base); }
});

test('T190 d, e, g: a link to a watched folder matches (real paths are compared), a folder outside matches nothing, and a watched folder that is gone is skipped without an error', () => {
  const root = tmp();
  const base = tmp();
  const outside = tmp();
  try {
    const a = mk(base, 'a');
    watchProject(root, 'game', a);
    fs.symlinkSync(a, path.join(base, 'link'));
    mk(a, 'sub');
    assert.equal(resolveProject(root, path.join(base, 'link', 'sub'))?.project, 'game');
    assert.equal(resolveProject(root, outside), null);
    assert.equal(resolveProject(root, path.join(base, 'does-not-exist')), null, 'a working folder that is not there matches nothing');
    rm(a);
    assert.equal(resolveProject(root, outside), null);
    assert.deepEqual(watchedProjects(root), [], 'the gone folder is left out of the list');
  } finally { rm(root); rm(base); rm(outside); }
});

test('T190 f: the same folder watched in two vaults gives the first vault', () => {
  const r1 = tmp();
  const r2 = tmp();
  const base = tmp();
  try {
    const a = mk(base, 'a');
    watchProject(r1, 'first', a);
    watchProject(r2, 'second', a);
    const found = resolveProject([{ name: 'v1', root: r1 }, { name: 'v2', root: r2 }], a);
    assert.equal(found.project, 'first');
    assert.equal(found.vault, 'v1');
  } finally { rm(r1); rm(r2); rm(base); }
});

test('T191 a, b, h: a new name that looks like an existing one is refused and names it, no file is made; allowNew lets it through', () => {
  const root = tmp();
  try {
    addProgress(root, { project: 'tripplanner', ...note });
    const known = knownProjects(root);
    for (const slip of ['trip-planner', 'tripplanne', 'tripplannerr']) {
      assert.throws(() => addProgress(root, { project: slip, ...note, known }), /did you mean "tripplanner"/, slip);
    }
    assert.deepEqual(files(root), ['tripplanner/testhost.md'], 'a refused call made no file');
    addProgress(root, { project: 'trip-planner', ...note, known, allowNew: true });
    assert.deepEqual(files(root).sort(), ['trip-planner/testhost.md', 'tripplanner/testhost.md']);
  } finally { rm(root); }
});

test('T191 c, d, e, g: an unrelated name, a short name one letter from another, the exact existing name and the first project of a vault all pass', () => {
  const root = tmp();
  try {
    addProgress(root, { project: 'game2', ...note });
    addProgress(root, { project: 'tripplanner', ...note });
    const known = knownProjects(root);
    addProgress(root, { project: 'phim', ...note, known });
    addProgress(root, { project: 'game1', ...note, known }); // 5 letters, one apart from game2: too short to be sure, so allowed
    addProgress(root, { project: 'tripplanner', ...note, known });
    const fresh = tmp();
    try { addProgress(fresh, { project: 'anything', ...note, known: knownProjects(fresh) }); } finally { rm(fresh); }
    assert.deepEqual(files(root).sort(), ['game1/testhost.md', 'game2/testhost.md', 'phim/testhost.md', 'tripplanner/testhost.md']);
  } finally { rm(root); }
});

test('T191 f: a name that is only watched (never written) counts as existing', () => {
  const root = tmp();
  const base = tmp();
  try {
    watchProject(root, 'tripplanner', mk(base, 'g'));
    assert.deepEqual([...knownProjects(root)], ['tripplanner']);
    assert.throws(() => addProgress(root, { project: 'trip-planner', ...note, known: knownProjects(root) }), /did you mean "tripplanner"/);
    assert.deepEqual(files(root), ['.watch/testhost.json'], 'only the watch file is there');
  } finally { rm(root); rm(base); }
});

test('T191: similarProject on a table of pairs', () => {
  const known = new Set(['tripplanner', 'game2', 'level-editor', 'mygame', 'abcde']);
  // 'my-game', 'a-b-c-d-e' and 'm-y-g-a-m-e' are what only the "same without dashes" rule catches: the names are short (the one-letter rule needs 8), or the dashes differ by more than one.
  const table = [['trip-planner', 'tripplanner'], ['tripplanne', 'tripplanner'], ['tripplannez', 'tripplanner'], ['leveleditor', 'level-editor'], ['level-edit0r', 'level-editor'], ['my-game', 'mygame'], ['a-b-c-d-e', 'abcde'], ['m-y-g-a-m-e', 'mygame'], ['game1', null], ['phim', null], ['tripplanner', null], ['planner', null], ['tripplannerxx', null]];
  for (const [name, like] of table) assert.equal(similarProject(name, known), like, name);
});

test('T194 cost: with 50 projects and 50 watched folders, resolving a folder and checking a name stay far below a second (the figures are printed)', () => {
  const root = tmp();
  const base = tmp();
  try {
    for (let i = 0; i < 50; i += 1) {
      const name = `proj-${String(i).padStart(2, '0')}x`;
      addProgress(root, { project: name, ...note });
      watchProject(root, name, mk(base, name));
    }
    const cwd = mk(base, 'proj-37x', 'src', 'deep');
    const t0 = performance.now();
    const found = resolveProject(root, cwd);
    const resolveMs = performance.now() - t0;
    const t1 = performance.now();
    const known = knownProjects(root);
    similarProject('proj-37', known);
    const guardMs = performance.now() - t1;
    console.log(`  resolve a folder among 50 watched: ${resolveMs.toFixed(1)} ms; list the 50 names and check one: ${guardMs.toFixed(1)} ms`);
    assert.equal(found.project, 'proj-37x');
    assert.ok(resolveMs < 1000 && guardMs < 1000, `${resolveMs} ms and ${guardMs} ms`);
  } finally { rm(root); rm(base); }
});
