// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 11b, threshold T17). living-docs-exempt — see the plan.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readUsage, evalInfo, healthOf, skillBoard, staleReasons } from '../skill-board.mjs';
import { skillHashOf } from '../skill-eval.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mg-board-'));
const line = (o) => JSON.stringify(o);
const T = (d) => `2026-12-0${d}T10:00:00.000Z`;

test('usage: counts per skill, success rate inputs, the newest use wins whatever the order, bad lines are counted not hidden', () => {
  const dir = tmp();
  const f = path.join(dir, 'u.jsonl');
  fs.writeFileSync(f, [
    line({ skill: 'a', status: 'ok', timestamp: T(3) }),
    line({ skill: 'a', status: 'fail', timestamp: T(1), error: 'boom' }),
    line({ skill: 'a', status: 'ok', timestamp: T(2) }),
    line({ skill: 'b', status: 'ok', timestamp: T(1) }),
    'not json',
    line({ skill: '', status: 'ok', timestamp: T(1) }),
    line({ skill: 'c', status: 'ok', timestamp: 'yesterday' }),
  ].join('\n') + '\n');
  const { usage, skipped } = readUsage(f);
  assert.deepEqual({ t: usage.a.totalRuns, ok: usage.a.successRuns, bad: usage.a.failRuns, last: usage.a.lastUsed, errs: usage.a.recentErrors }, { t: 3, ok: 2, bad: 1, last: T(3), errs: ['boom'] });
  assert.equal(usage.b.totalRuns, 1);
  assert.equal(usage.c, undefined);
  assert.equal(skipped, 3);
  assert.deepEqual(readUsage(path.join(dir, 'missing.jsonl')), { usage: {}, skipped: 0 });
  fs.rmSync(dir, { recursive: true });
});

const report = (w, wo, over = {}) => ({
  skill: 's',
  totals: { with: { passed: w, total: 12, errors: 0, skipped: 0 }, without: { passed: wo, total: 12, errors: 0, skipped: 0 } },
  results: Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, with: { pass: i < w, failed: i < w ? [] : ['names the tool'] }, without: { pass: i < wo, failed: [] } })),
  ...over,
});

test('eval score is the with-skill pass rate x 10 and delta is with minus without; "worse than bare" counts the cases only the bare model passed', () => {
  const i = evalInfo(report(9, 4));
  assert.equal(i.score, 7.5);
  assert.equal(i.delta, (9 - 4) / 12);
  assert.deepEqual(i.worse, []);
  assert.equal(i.failing.length, 3);
  assert.match(i.failing[0], /Lần chạy task "c9" rớt ở tiêu chí: names the tool/);
  // the skill passes c0..c3 and fails c4..c11; the bare model passes c0..c8: c4..c8 are cases the skill made worse
  assert.deepEqual(evalInfo(report(4, 9)).worse, ['c4', 'c5', 'c6', 'c7', 'c8']);
});

test('a run that stopped, failed calls or never reached cases gives no score at all', () => {
  for (const r of [report(9, 4, { aborted: 'stopped after 3 calls in a row failed' }), (() => { const x = report(9, 4); x.totals.with.errors = 1; return x; })(), (() => { const x = report(9, 4); x.totals.without.skipped = 2; return x; })()]) {
    const i = evalInfo(r);
    assert.equal(i.score, null);
    assert.equal(i.delta, null);
    assert.ok(i.incomplete);
  }
});

const eff = (score, delta = 0.4, worse = []) => ({ score, delta, worse, failing: [], incomplete: null });
const us = (ok, fail) => ({ totalRuns: ok + fail, successRuns: ok, failRuns: fail, lastUsed: T(1), recentErrors: [] });

test('health follows the private rules, in the private order and at the private thresholds', () => {
  const h = (p) => healthOf({ skill: 's', hasCases: true, ...p }).health;
  assert.equal(h({ info: null, usage: null }), '⚪ Untested');
  assert.equal(h({ info: eff(9.5, 0.4, ['c1']), usage: null }), '🔴 Degraded');
  assert.equal(h({ info: eff(10, 0.4, ['c1']), usage: us(10, 0) }), '🔴 Degraded', 'a worse-than-bare case beats a perfect score');
  assert.equal(h({ info: eff(6.9), usage: null }), '🔴 Poor');
  assert.equal(h({ info: eff(7.0), usage: null }), '🟡 Moderate', '7.0 is acceptable');
  assert.equal(h({ info: eff(6.9), usage: us(1, 9) }), '🔴 Poor', 'Poor is checked before High Error');
  assert.equal(h({ info: null, usage: us(2, 2) }), '🔴 High Error');
  assert.equal(h({ info: eff(8), usage: us(2, 2) }), '🔴 High Error', 'High Error is checked before Moderate');
  assert.equal(h({ info: null, usage: us(3, 1) }), '🟡 Warning', '75% is not high error');
  assert.equal(h({ info: eff(8.9), usage: null }), '🟡 Moderate');
  assert.equal(h({ info: eff(9.0), usage: null }), '🟢 Good');
  assert.equal(h({ info: null, usage: us(18, 2) }), '🟡 Warning', '90% is a warning');
  assert.equal(h({ info: null, usage: us(19, 1) }), '🟢 Good', '95% is good');
  assert.equal(h({ info: eff(10), usage: us(20, 0) }), '🟢 Good');
});

test('a stale report only takes a Good row down; a red or yellow row is not made to look better or worse, and no report means nothing to be stale', () => {
  const stale = ['SKILL.md changed'];
  assert.equal(healthOf({ skill: 's', info: eff(10), usage: null, stale }).health, '🟡 Warning (Stale Eval)');
  assert.equal(healthOf({ skill: 's', info: eff(5), usage: null, stale }).health, '🔴 Poor');
  assert.equal(healthOf({ skill: 's', info: eff(8), usage: null, stale }).health, '🟡 Moderate');
  assert.equal(healthOf({ skill: 's', info: null, usage: us(20, 0), stale }).health, '🟢 Good');
  const r = healthOf({ skill: 's', info: eff(10), usage: null, stale });
  assert.match(r.issues[0], /Báo cáo eval đã cũ.*10\.0\/10/);
});

test('board: shipped skill and learned skill rows, the measured numbers in the private format, stale after the skill text changes, usage from the log', async () => {
  const root = tmp();
  const vault = tmp();
  const folder = path.join(root, '.agents', 'skills', 'util-s');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'SKILL.md'), '---\nname: s\ndescription: a skill\n---\nbody\n');
  fs.writeFileSync(path.join(folder, 'cases.jsonl'), line({ id: 'c0', kind: 'positive', prompt: 'p', criteria: [] }) + '\n');
  fs.mkdirSync(path.join(vault, 'skill-evals'), { recursive: true });
  const rep = report(11, 4, { skill_hash: skillHashOf(folder), date: T(2) });
  fs.writeFileSync(path.join(vault, 'skill-evals', 's-1.json'), JSON.stringify(rep));
  const log = path.join(vault, 'u.jsonl');
  fs.writeFileSync(log, [line({ skill: 's', status: 'ok', timestamp: T(3) }), line({ skill: 's', status: 'ok', timestamp: T(2) }), line({ skill: 'learned-x', status: 'fail', timestamp: T(1), error: 'x' })].join('\n') + '\n');
  const learned = [{ name: 'learned-x', status: 'fresh' }, { name: 'bad', status: 'invalid', problems: ['no description'] }];
  let b = skillBoard({ root, vault, usageFile: log, learned });
  const s = b.skills.find((r) => r.name === 'util-s');
  assert.deepEqual({ runs: s.totalRuns, ok: s.successRate, score: s.evalScore, delta: s.delta, health: s.health, doc: s.docPath, last: s.lastUsed }, { runs: 2, ok: '100%', score: '9.2/10', delta: '58%', health: '🟢 Good', doc: '.agents/skills/util-s/SKILL.md', last: T(3) });
  const l = b.skills.find((r) => r.name === 'learned-x');
  assert.deepEqual({ runs: l.totalRuns, ok: l.successRate, score: l.evalScore, health: l.health, doc: l.docPath }, { runs: 1, ok: '0%', score: 'No Eval', health: '🔴 High Error', doc: 'skills-learned/learned-x/SKILL.md' });
  assert.match(b.skills.find((r) => r.name === 'bad').issues.join(' '), /no description/);
  assert.deepEqual(b.skills.map((r) => r.name).slice(0, 2), ['util-s', 'learned-x'], 'newest use first, unused last');
  // the skill text changes after the measurement
  fs.appendFileSync(path.join(folder, 'SKILL.md'), 'one more rule\n');
  b = skillBoard({ root, vault, usageFile: log, learned: [] });
  const after = b.skills.find((r) => r.name === 'util-s');
  assert.equal(after.health, '🟡 Warning (Stale Eval)');
  assert.equal(after.evalScore, '9.2/10', 'the score stays what the report says');
  // no usage log and no report: untested, and a skill without cases says why it cannot be measured
  fs.rmSync(path.join(vault, 'skill-evals'), { recursive: true });
  fs.rmSync(path.join(folder, 'cases.jsonl'));
  b = skillBoard({ root, vault, usageFile: path.join(vault, 'none.jsonl'), learned: [] });
  assert.equal(b.skills[0].health, '⚪ Untested');
  assert.match(b.skills[0].suggestions[0], /chưa có ca đo/);
  fs.rmSync(root, { recursive: true });
  fs.rmSync(vault, { recursive: true });
});

test('a report with no hash is stale only when the skill files were saved after it', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'SKILL.md'), 'x');
  const t = fs.statSync(path.join(dir, 'SKILL.md')).mtimeMs;
  assert.deepEqual(staleReasons(dir, {}, t + 60000), []);
  assert.equal(staleReasons(dir, {}, t - 60000).length, 1);
  fs.rmSync(dir, { recursive: true });
});
