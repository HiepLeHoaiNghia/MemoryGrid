// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18, threshold T27); living-docs-exempt — see the plan
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { conflictLines, conflicts, factConflicts, noteConflicts, numbersOf } from '../conflicts.mjs';
import { consolidate } from '../consolidate.mjs';
import { createCaptureKg } from '../tier0/capture-kg.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MG = path.join(HERE, '..', '..', 'mg-cli', 'mg.mjs');
const fixture = (n) => JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', `conflicts-${n}.json`), 'utf8'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cf-'));
const put = (root, rel, text) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const hashDir = (dir) => {
  const h = crypto.createHash('sha256');
  (function walk(d) { for (const n of fs.readdirSync(d).sort()) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else h.update(`${path.relative(dir, p)}\0`).update(fs.readFileSync(p)); } })(dir);
  return h.digest('hex');
};

/** A vault from a fixture: the notes as `disagree/pN-a.md`..., the facts through the real knowledge graph code. */
function vaultOf(fx) {
  const root = tmp();
  fx.disagree.forEach(([a, b], i) => { put(root, `disagree/p${i}-a.md`, `# Topic ${i}\n\n${a}\n`); put(root, `disagree/p${i}-b.md`, `# Topic ${i}\n\n${b}\n`); });
  fx.agree.forEach(([a, b], i) => { put(root, `agree/p${i}-a.md`, `# Same ${i}\n\n${a}\n`); put(root, `agree/p${i}-b.md`, `# Same ${i}\n\n${b}\n`); });
  fx.single.forEach((t, i) => put(root, `single/s${i}.md`, `# Single ${i}\n\n${t}\n`));
  const kg = createCaptureKg({ root, reindexPaths: () => [] });
  for (const [s, p, o1, o2] of fx.kg.conflict) { kg.kgAdd({ subject: s, predicate: p, object: o1, valid_from: '2023-01-01' }); kg.kgAdd({ subject: s, predicate: p, object: o2, valid_from: '2024-01-01', multi: true }); } // multi: the fixture plants two open values on purpose; without it kg_add would end the first
  for (const [s, p, o] of fx.kg.consistent) { kg.kgAdd({ subject: s, predicate: p, object: o, valid_from: '2023-01-01' }); kg.kgAdd({ subject: s, predicate: p, object: o, valid_from: '2023-01-01' }); }
  for (const [s, p, o1, o2] of fx.kg.replaced) { kg.kgAdd({ subject: s, predicate: p, object: o1, valid_from: '2020-01-01', valid_to: '2022-12-31' }); kg.kgAdd({ subject: s, predicate: p, object: o2, valid_from: '2023-01-01' }); }
  return root;
}

function judge(fx) {
  const root = vaultOf(fx);
  try {
    const before = hashDir(root);
    const r = conflicts(root, { top: 1000 });
    assert.equal(hashDir(root), before, 'nothing is written');
    const key = (a, b) => [a, b].sort().join('|');
    const flagged = new Set(r.notes.pairs.map((p) => key(p.a, p.b)));
    const planted = fx.disagree.map((_, i) => key(`disagree/p${i}-a.md`, `disagree/p${i}-b.md`));
    const agreeing = fx.agree.map((_, i) => key(`agree/p${i}-a.md`, `agree/p${i}-b.md`));
    return {
      facts: r.facts.map((f) => `${f.subject}|${f.predicate}`).sort(),
      expectedFacts: fx.kg.conflict.map(([s, p]) => `${s}|${p}`).sort(),
      found: planted.filter((k) => flagged.has(k)).length,
      falseAlarms: agreeing.filter((k) => flagged.has(k)).length,
      others: [...flagged].filter((k) => !planted.includes(k) && !agreeing.includes(k)),
      enough: r.notes.enough,
    };
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test('numbersOf counts what a note states and leaves out what differs between notes that agree', () => {
  const n = (t) => [...numbersOf(t)].sort();
  assert.deepEqual(n('the deploy takes 15 minutes, or 40min on a bad day'), ['15', '40']);
  assert.deepEqual(n('# Note 12\n\nrate 3.5 and 1,5'), ['1.5', '3.5']);
  assert.deepEqual(n('on 2026-12-04 at 10:30 in 2025 and 1999'), []);
  assert.deepEqual(n('steps:\n1. first 7\n2) second'), ['7']);
  assert.deepEqual(n('```\n99 in code\n```\nand `42` inline and 8 outside'), ['8']);
  assert.deepEqual(n('---\nid: 5\n---\nbody 6'), ['6']);
  assert.deepEqual(n('v2.1 and h264 and file_3 and 4-5'), []);
  assert.deepEqual(n('007 and 7'), ['7']);
});

test('T27 fixture A (tuned on): the facts and the notes', () => {
  const j = judge(fixture('a'));
  assert.deepEqual(j.facts, j.expectedFacts, 'exactly the 5 facts that hold two values at once; the 5 consistent ones and the 3 replaced ones are not reported');
  assert.equal(j.enough, true);
  assert.ok(j.found >= 7, `found ${j.found} of 10 pairs that state different numbers`);
  assert.ok(j.falseAlarms <= 2, `${j.falseAlarms} of 10 agreeing pairs flagged`);
  assert.deepEqual(j.others, [], 'no pair made of unrelated notes');
});

test('T27 fixture B (written before tuning): the facts and the notes', () => {
  const j = judge(fixture('b'));
  assert.deepEqual(j.facts, j.expectedFacts);
  assert.equal(j.enough, true);
  assert.ok(j.found >= 7, `found ${j.found} of 10`);
  assert.ok(j.falseAlarms <= 2, `${j.falseAlarms} of 10 agreeing pairs flagged`);
  assert.deepEqual(j.others, []);
});

test('facts: overlapping values conflict, a value that replaced another does not, an open-ended fact overlaps a later one, and the same value twice is one value', () => {
  const root = tmp();
  try {
    const kg = createCaptureKg({ root, reindexPaths: () => [] });
    kg.kgAdd({ subject: 'S', predicate: 'p', object: 'a', valid_from: '2020-01-01', valid_to: '2020-12-31' });
    kg.kgAdd({ subject: 'S', predicate: 'p', object: 'b', valid_from: '2021-01-01' });
    assert.deepEqual(factConflicts(root), [], 'a ended and b started later: a history');
    kg.kgAdd({ subject: 'S', predicate: 'p', object: 'c', valid_from: '2020-06-01', valid_to: '2020-06-30' });
    const c = factConflicts(root);
    assert.equal(c.length, 1);
    assert.deepEqual(c[0].values.map((v) => v.object).sort(), ['a', 'c']);
    kg.kgAdd({ subject: 'T', predicate: 'p', object: 'x' });
    kg.kgAdd({ subject: 'T', predicate: 'p', object: 'y', valid_from: '2030-01-01', multi: true });
    assert.equal(factConflicts(root).length, 2, 'an open fact (no end) overlaps a later one');
    kg.kgAdd({ subject: 'U', predicate: 'p', object: 'Same Value', valid_from: '2020-01-01' });
    kg.kgAdd({ subject: 'u', predicate: 'P', object: ' same   value ', valid_from: '2022-01-01' });
    assert.equal(factConflicts(root).length, 2, 'one subject and predicate written in two ways, with one value written in two ways: no conflict');
    kg.kgAdd({ subject: 'V', predicate: 'p', object: 'a' });
    kg.kgAdd({ subject: 'V', predicate: 'q', object: 'b' });
    assert.equal(factConflicts(root).length, 2, 'two predicates of one subject are two questions');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('notes: fewer notes than the groups need says so and checks none; a vault with no kg folder has no fact conflicts', () => {
  const root = tmp();
  try {
    put(root, 'a.md', '# A\n\nthe deploy takes 15 minutes from the merge to the green health check\n');
    put(root, 'b.md', '# B\n\nthe deploy takes 40 minutes from the merge to the green health check\n');
    const r = conflicts(root, { top: 1000 });
    assert.deepEqual(r.facts, []);
    assert.equal(r.notes.enough, false);
    assert.deepEqual(r.notes.pairs, []);
    assert.match(conflictLines(r).join('\n'), /at least 10 notes of 20 words or more are needed/);
    assert.equal(noteConflicts(root).enough, false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

/** Twenty unrelated notes of 25 distinct words each: enough notes to compare, and a theme of up to 13 notes stays under the half of the notes that the grouping ignores. */
const fillers = (root) => {
  const w = (i) => Array.from({ length: 25 }, (_, k) => `word${i}x${k}`).join(' ');
  for (let i = 0; i < 20; i++) put(root, `x/o${i}.md`, `# Other ${i}\n\n${w(i)}\n`);
};
const theme = (i, n) => `# Theme ${i}\n\nthe weekly planning meeting for the mobile team covers the backlog the sprint stories and the owners of each story for ${n} minutes on Monday morning before the standup\n`;

test('a group of more than 12 notes is a theme and is not compared in pairs; 12 are', () => {
  const root = tmp();
  try {
    fillers(root);
    for (let i = 0; i < 13; i++) put(root, `t/n${i}.md`, theme(i, 10 + i));
    const big = consolidate(root);
    assert.deepEqual(big.clusters.map((c) => c.notes.length), [13], 'the 13 notes are one group');
    assert.deepEqual(noteConflicts(root).pairs, []);
    fs.rmSync(path.join(root, 't/n12.md'));
    assert.equal(noteConflicts(root).total, 66, 'a group of 12 is compared: 66 pairs of different numbers');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a number only one of two notes has is not a disagreement', () => {
  const root = tmp();
  try {
    fillers(root);
    put(root, 'a.md', theme(0, 15));
    put(root, 'b.md', `${theme(0, 15)}\nAnd the notes are sent to 3 people afterwards.\n`);
    assert.deepEqual(noteConflicts(root).pairs, []);
    put(root, 'c.md', theme(0, 40));
    assert.equal(noteConflicts(root).pairs.length, 2, 'c differs from a and from b on both sides');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a date written year first is not a number, even for a year that is not in the 1900s or 2000s', () => {
  assert.deepEqual([...numbersOf('written on 1850-01-01 and 04-12-2026 and 2026/12/04 and 2026.12.04')].sort(), []);
});

test('the report is readable and says it is a difference in numbers, not a contradiction', () => {
  const fx = fixture('a');
  const root = vaultOf(fx);
  try {
    const text = conflictLines(conflicts(root)).join('\n');
    assert.match(text, /5 fact\(s\) with two different values at the same time/);
    assert.match(text, /different numbers \(a difference in numbers, not proof that they contradict each other\)/);
    assert.match(text, /Acme \| office city: Berlin \(2024-01-01 to now\) {2}vs {2}Paris \(2023-01-01 to now\)/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 41, T116): processor time of this process, not the wall clock (conflicts() is synchronous); see the same change in review.test.mjs (Phase 39).
test('5000 notes are checked in under 10 seconds of processor time', () => {
  const root = tmp();
  try {
    for (let i = 0; i < 5000; i++) put(root, `d${i % 40}/n${i}.md`, `# Note ${i}\n\nsome words about topic${i % 211} and item${i % 389} with enough more words to count as a note of twenty words in total for the comparison ${i % 17}\n`);
    const before = process.cpuUsage(), t0 = Date.now();
    conflicts(root);
    const used = process.cpuUsage(before);
    const ms = Math.round((used.user + used.system) / 1000);
    console.log(`# 5000 notes: ${ms} ms of processor time, ${Date.now() - t0} ms wall clock`);
    assert.ok(ms < 10_000, `${ms} ms of processor time`);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('`mg memory conflicts` prints the same, as JSON too, and writes nothing', () => {
  const root = vaultOf(fixture('a'));
  const home = tmp();
  try {
    const before = hashDir(root);
    const env = { PATH: process.env.PATH, HOME: home, MG_MEMORY_VAULT: root };
    const r = spawnSync(process.execPath, [MG, 'memory', 'conflicts', '--json'], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).facts.length, 5);
    assert.match(spawnSync(process.execPath, [MG, 'memory', 'conflicts'], { env, encoding: 'utf8' }).stdout, /fact\(s\) with two different values/);
    assert.equal(hashDir(root), before);
    assert.match(spawnSync(process.execPath, [MG, 'memory', 'conflicts', '--similarity=2'], { env, encoding: 'utf8' }).stderr, /--similarity must be a number above 0 and up to 1/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true }); }
});

test('the similarity bar of the groups is passed on: a bar of 0.99 leaves out paraphrases that the default groups', () => {
  const root = vaultOf(fixture('a'));
  try {
    assert.ok(noteConflicts(root, { similarity: 0.99 }).total < noteConflicts(root).total);
    assert.equal(conflicts(root, { similarity: 0.99 }).notes.total, noteConflicts(root, { similarity: 0.99 }).total);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the pairs come with the fewest different numbers first, and only the top ones are shown while the total is kept', () => {
  const root = tmp();
  try {
    fillers(root);
    put(root, 'one.md', theme(0, 15));
    put(root, 'two.md', theme(0, 40));
    put(root, 'many-a.md', `${theme(1, 11)}\nAlso 21 22 23 24 people and 31 32 33 items.\n`);
    put(root, 'many-b.md', `${theme(1, 12)}\nAlso 41 42 43 44 people and 51 52 53 items.\n`);
    const all = noteConflicts(root, { top: 100 });
    assert.ok(all.total >= 2);
    const diff = all.pairs.map((p) => p.a_only.length + p.b_only.length);
    assert.deepEqual(diff, [...diff].sort((x, y) => x - y), 'ranked by the number of different numbers');
    const one = noteConflicts(root, { top: 1 });
    assert.equal(one.pairs.length, 1);
    assert.equal(one.total, all.total, 'the total counts every pair');
    assert.deepEqual([one.pairs[0].a, one.pairs[0].b].sort(), ['one.md', 'two.md'], 'the cleanest difference first: one number against one number');
    assert.equal(noteConflicts(root).pairs.length <= 20, true);
    assert.match(conflictLines(conflicts(root, { top: 1 })).join('\n'), /the 1 with the fewest different numbers first/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('`mg memory conflicts --top` limits the notes shown and refuses a bad value', () => {
  const root = vaultOf(fixture('a'));
  const home = tmp();
  try {
    const env = { PATH: process.env.PATH, HOME: home, MG_MEMORY_VAULT: root };
    const r = JSON.parse(spawnSync(process.execPath, [MG, 'memory', 'conflicts', '--json', '--top=3'], { env, encoding: 'utf8' }).stdout);
    assert.equal(r.notes.pairs.length, 3);
    assert.ok(r.notes.total >= 10);
    assert.match(spawnSync(process.execPath, [MG, 'memory', 'conflicts', '--top=0'], { env, encoding: 'utf8' }).stderr, /--top must be a whole number from 1 to 100000/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true }); }
});

test('without --top at most 20 pairs are shown, and the total says how many there are', () => {
  const root = tmp();
  try {
    fillers(root);
    for (let p = 0; p < 25; p++) {
      const stock = Array.from({ length: 22 }, (_, k) => `pair${p}w${k}`).join(' ');
      put(root, `pairs/a${p}.md`, `# A ${p}\n\n${stock} takes 15 minutes\n`);
      put(root, `pairs/b${p}.md`, `# B ${p}\n\n${stock} takes 40 minutes\n`);
    }
    const r = noteConflicts(root);
    assert.equal(r.total, 25);
    assert.equal(r.pairs.length, 20);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
