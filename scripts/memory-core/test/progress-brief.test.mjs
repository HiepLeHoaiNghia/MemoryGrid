// plan-exempt — plans/261209-omp-progress-brief/plan.md (Phase 1, threshold T240). living-docs-exempt — test of the project of the working folder coming first in briefText (scripts/memory-core/progress.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addProgress, briefText, watchProject, BRIEF_CAP } from '../progress.mjs';

const NOW = new Date('2026-12-09T10:00:00');
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-brief-')));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
// All twelve have the same age and status, so the order is the alphabetical one: `zulu` is last, and the cap of the brief cuts it.
const NAMES = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'zulu'];

function twelve() {
  const root = tmp();
  const dir = tmp(); // the folder of `zulu`
  for (const name of NAMES) addProgress(root, { project: name, status: 'in-progress', text: `line of ${name}: ${'x'.repeat(150)}`, now: new Date('2026-12-09T09:00:00') });
  watchProject(root, 'zulu', dir);
  return { root, dir };
}

test('T240 a: the project of the working folder is first, says (this folder), and is not cut by the cap that cuts it without the folder', () => {
  const { root, dir } = twelve();
  try {
    const without = briefText(root, { now: NOW });
    assert.ok(without.includes('more projects'), 'precondition: the cap trims this brief');
    assert.ok(!without.includes('- zulu'), 'precondition: zulu is the one the cap drops');
    const withFolder = briefText(root, { now: NOW, cwd: dir });
    assert.match(withFolder.split('\n')[1], /^- zulu \(this folder\): in-progress \(2026-12-09 09:00, 0 days ago\): line of zulu/);
    assert.ok(withFolder.includes('more projects'), 'the cap still holds');
    assert.ok(withFolder.length <= BRIEF_CAP + 40, `${withFolder.length} chars`);
    assert.equal(withFolder.split('\n').filter((l) => l.includes('zulu')).length, 1, 'zulu appears once, not twice');
  } finally { rm(root); rm(dir); }
});

test('T240 b: a folder below the watched one counts as inside it', () => {
  const { root, dir } = twelve();
  try {
    const sub = path.join(dir, 'src', 'levels');
    fs.mkdirSync(sub, { recursive: true });
    assert.equal(briefText(root, { now: NOW, cwd: sub }), briefText(root, { now: NOW, cwd: dir }));
    assert.match(briefText(root, { now: NOW, cwd: sub }).split('\n')[1], /^- zulu \(this folder\)/);
  } finally { rm(root); rm(dir); }
});

test('T240 c: with no folder, or a folder outside every watched one, the text is exactly what it was', () => {
  const { root, dir } = twelve();
  const elsewhere = tmp();
  try {
    const plain = briefText(root, { now: NOW });
    assert.equal(briefText(root, { now: NOW, cwd: undefined }), plain);
    assert.equal(briefText(root, { now: NOW, cwd: elsewhere }), plain);
    assert.equal(briefText(root, { now: NOW, cwd: path.join(elsewhere, 'does-not-exist') }), plain, 'a folder that is gone matches nothing');
    assert.ok(!plain.includes('(this folder)'));
  } finally { rm(root); rm(dir); rm(elsewhere); }
});
