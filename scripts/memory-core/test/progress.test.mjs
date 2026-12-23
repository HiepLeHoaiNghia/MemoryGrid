// plan-exempt — plans/261208-progress-log/plan.md (Phase 1, thresholds T160 and T161). living-docs-exempt — test of scripts/memory-core/progress.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MG_ROOT } from '../../../tests/_root.mjs';
import { addProgress, showProject, listProjects, importPlan, changelogOf, briefText } from '../progress.mjs';

const FAKE_KEY = ['gho', '_', 'a1B2'.repeat(9)].join(''); // joined at run time: the write gate would refuse this file if the key stood in it whole
const at = (s) => new Date(s); // a local time such as 2026-12-08T14:03:00 (no zone: the file holds local time)
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mg-progress-'));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
process.env.MG_PROGRESS_HOST = 'testhost'; // plan-exempt — plans/261210-progress-writers/plan.md (Phase 2, T260): a fixed machine name, so the files this test expects have fixed names
const files = (root) => {
  const base = path.join(root, 'progress');
  const out = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else out.push(path.relative(base, p)); } };
  if (fs.existsSync(base)) walk(base);
  return out.sort();
};

test('T160 a, b, f: the first line creates the file with a header, the second only adds at the end (earlier bytes untouched), each takes well under a second, and no git is needed', () => {
  const root = tmp();
  try {
    const t0 = performance.now();
    const one = addProgress(root, { project: 'tripplanner', status: 'in-progress', text: 'built level 3', metrics: ['fps=58'], now: at('2026-12-08T14:03:00') });
    const ms1 = performance.now() - t0;
    assert.equal(one.created, true);
    assert.equal(one.line, '- 2026-12-08 14:03 | in-progress | built level 3 | fps=58');
    const file = path.join(root, 'progress', 'tripplanner', 'testhost.md');
    const before = fs.readFileSync(file);
    assert.match(before.toString(), /^---\ntype: progress\nproject: tripplanner\nhost: testhost\n---\n# tripplanner: progress \(testhost\)\n\n- 2026-12-08 14:03 \| in-progress \| built level 3 \| fps=58\n$/);
    const t1 = performance.now();
    const two = addProgress(root, { project: 'tripplanner', status: 'done', text: 'submitted to the portal', now: at('2026-12-09T09:00:00') });
    const ms2 = performance.now() - t1;
    assert.equal(two.created, false);
    const after = fs.readFileSync(file);
    assert.ok(after.subarray(0, before.length).equals(before), 'the earlier bytes are the same');
    assert.equal(after.subarray(before.length).toString(), '- 2026-12-09 09:00 | done | submitted to the portal\n');
    assert.ok(ms1 < 1000 && ms2 < 1000, `one write took ${ms1.toFixed(1)} ms and ${ms2.toFixed(1)} ms`);
    console.log(`  add took ${ms1.toFixed(1)} ms (creating) and ${ms2.toFixed(1)} ms (adding)`);
    assert.equal(fs.existsSync(path.join(root, '.git')), false, 'no git folder was made');
  } finally { rm(root); }
});

test('T160 c: a bad project, status, text, metric or a secret is refused and no file is made; a pipe in the text comes back as it was written', () => {
  const root = tmp();
  try {
    const good = { project: 'tripplanner', status: 'note', text: 'ok', now: at('2026-12-08T14:03:00') };
    const bad = [
      { project: '../x' }, { project: 'A' }, { project: 'a b' }, { project: '' }, { project: 'x'.repeat(65) }, { project: undefined },
      { status: 'finished' }, { status: undefined },
      { text: 'two\nlines' }, { text: 'tab\there' }, { text: 'x'.repeat(301) }, { text: '   ' },
      { metrics: ['a=1', 'b=2', 'c=3', 'd=4', 'e=5', 'f=6'] }, { metrics: ['Bad=1'] }, { metrics: ['fps=58 x=1'] }, { metrics: ['fps'] }, { metrics: 'fps=58' },
      { text: `the key is ${FAKE_KEY}` },
    ];
    for (const b of bad) assert.throws(() => addProgress(root, { ...good, ...b }), Error, JSON.stringify(b).slice(0, 80));
    assert.deepEqual(files(root), [], 'a refused call made no file');
    addProgress(root, { ...good, text: 'a | b \\ c' });
    assert.equal(showProject(root, 'tripplanner', { now: at('2026-12-08T15:00:00') }).last.text, 'a | b \\ c');
  } finally { rm(root); }
});

test('T160 d: show gives the last line, its age, the stale flag at the limit and one day past it, and the count by status; a project with nothing is not an error', () => {
  const root = tmp();
  try {
    addProgress(root, { project: 'game', status: 'planned', text: 'first', now: at('2026-12-01T10:00:00') });
    addProgress(root, { project: 'game', status: 'in-progress', text: 'second', metrics: ['fps=58'], now: at('2026-12-02T10:00:00') });
    addProgress(root, { project: 'game', status: 'in-progress', text: 'third', now: at('2026-12-03T10:00:00') });
    const sevenDays = showProject(root, 'game', { now: at('2026-12-10T10:00:00') });
    assert.equal(sevenDays.age_days, 7);
    assert.equal(sevenDays.stale, false, 'seven days is the limit, not past it');
    assert.equal(showProject(root, 'game', { now: at('2026-12-11T10:00:00') }).stale, true, 'eight days is past it');
    assert.equal(showProject(root, 'game', { now: at('2026-12-11T10:00:00'), staleDays: 10 }).stale, false);
    assert.deepEqual(sevenDays.by_status, { planned: 1, 'in-progress': 2 });
    assert.equal(sevenDays.entries, 3);
    assert.equal(sevenDays.last.text, 'third');
    assert.deepEqual(showProject(root, 'nothing-yet', { now: at('2026-12-11T10:00:00') }), { project: 'nothing-yet', entries: 0, message: 'nothing recorded yet' });
    assert.throws(() => showProject(root, '../x'), /project must be/);
  } finally { rm(root); }
});

test('T160 e: list puts the stale projects first, the oldest first, then the others', () => {
  const root = tmp();
  try {
    addProgress(root, { project: 'fresh', status: 'note', text: 'a', now: at('2026-12-10T09:00:00') });
    addProgress(root, { project: 'old-one', status: 'note', text: 'a', now: at('2026-11-20T09:00:00') });
    addProgress(root, { project: 'older', status: 'note', text: 'a', now: at('2026-11-01T09:00:00') });
    addProgress(root, { project: 'middle', status: 'note', text: 'a', now: at('2026-12-06T09:00:00') });
    const rows = listProjects(root, { now: at('2026-12-11T09:00:00') });
    assert.deepEqual(rows.map((r) => `${r.project}:${r.stale}`), ['older:true', 'old-one:true', 'middle:false', 'fresh:false']);
    assert.deepEqual(listProjects(tmp()), []);
  } finally { rm(root); }
});

test('the brief lists the live projects before the stale ones, stays under its cap, and is empty when nothing is recorded', () => {
  const root = tmp();
  try {
    assert.equal(briefText(root, { now: at('2026-12-11T09:00:00') }), '');
    addProgress(root, { project: 'fresh', status: 'in-progress', text: 'going well', now: at('2026-12-10T09:00:00') });
    addProgress(root, { project: 'stale-one', status: 'blocked', text: 'waiting for the portal', now: at('2026-11-20T09:00:00') });
    const text = briefText(root, { now: at('2026-12-11T09:00:00') });
    assert.ok(text.indexOf('fresh') < text.indexOf('stale-one'), 'stale last');
    assert.match(text, /stale-one: blocked .*STALE: no update for more than 7 days: waiting for the portal/);
    assert.doesNotMatch(text.split('\n').find((l) => l.includes('fresh')), /STALE/);
    for (let i = 0; i < 60; i += 1) addProgress(root, { project: `p${i}`, status: 'note', text: 'x'.repeat(100), now: at('2026-12-10T09:00:00') });
    const capped = briefText(root, { now: at('2026-12-11T09:00:00') });
    assert.ok(capped.length <= 1500 + 60, `the brief is ${capped.length} characters`);
    assert.match(capped, /more projects/);
  } finally { rm(root); }
});

test('T161: import reads a Changelog table and dash lines, and a second run adds nothing', () => {
  const root = tmp();
  try {
    const plan = path.join(root, 'plan.md');
    fs.writeFileSync(plan, [
      '# Plan', '', '## Notes', '', '| 2020-01-01 | not | changelog |', '', '## Changelog', '',
      '| Date | Phase | Note |', '| ---- | ----- | ---- |',
      '| 2026-12-08 | Plan created | Onboarded the project |',
      '| 2026-12-09 | Phase 1 | Built a | b `pipe` |', '',
      '- 2026-12-10: dash line text', '- 2026-12-11 — em dash text', '', '## After', '- 2026-12-12: not in the changelog', ''].join('\n'));
    assert.deepEqual(changelogOf(fs.readFileSync(plan, 'utf8')).map((c) => c.date), ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']);
    const first = importPlan(root, 'imp', plan);
    assert.equal(first.added, 4);
    assert.equal(importPlan(root, 'imp', plan).added, 0, 'the second run adds nothing');
    assert.equal(showProject(root, 'imp', { now: at('2026-12-12T00:00:00') }).entries, 4);
    const empty = path.join(root, 'empty.md');
    fs.writeFileSync(empty, '# no changelog here\n');
    assert.deepEqual(importPlan(root, 'imp2', empty), { path: 'progress/imp2/testhost.md', added: 0, skipped: 0 });
    assert.equal(fs.existsSync(path.join(root, 'progress', 'imp2')), false);
  } finally { rm(root); }
});

test('T160 h: the last line is the newest in time, not the last in the file (a plan imported later adds older lines at the end); a project in two vaults counts once, by its newest line', () => {
  const a = tmp();
  const b = tmp();
  try {
    addProgress(a, { project: 'game', status: 'in-progress', text: 'newest, written first', now: at('2026-12-08T14:00:00') });
    const plan = path.join(a, 'plan.md');
    fs.writeFileSync(plan, '## Changelog\n\n| Date | Phase | Note |\n| --- | --- | --- |\n| 2026-12-01 | Plan created | the old start |\n');
    importPlan(a, 'game', plan);
    const now = at('2026-12-09T09:00:00');
    assert.equal(showProject(a, 'game', { now }).last.text, 'newest, written first', 'the imported old line is at the end of the file and is not the last update');
    addProgress(b, { project: 'game', status: 'blocked', text: 'older copy in another vault', now: at('2026-12-02T10:00:00') });
    addProgress(b, { project: 'other', status: 'note', text: 'only in b', now: at('2026-12-08T10:00:00') });
    const roots = [{ name: 'a', root: a }, { name: 'b', root: b }];
    const rows = listProjects(roots, { now });
    assert.deepEqual(rows.map((r) => `${r.project}@${r.vault}`).sort(), ['game@a', 'other@b']);
    assert.equal(showProject(roots, 'game', { now }).vault, 'a');
  } finally { rm(a); rm(b); }
});
