// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 5, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
import test from 'node:test';
import assert from 'node:assert/strict';
import { BUDGET, percentile, verdict } from '../bench.mjs';

const GOOD = { indexSecondsPer10k: 30, warmP95Ms: 20, coldStartMs: 400, rssMb: 120, indexToMarkdown: 1.5 };

test('measurements inside every budget line pass', () => {
  assert.ok(verdict(GOOD).every((x) => x.pass));
});

test('each budget line fails on its own, and only that line fails', () => {
  const over = { indexSecondsPer10k: BUDGET.indexSecondsPer10k + 1, warmP95Ms: BUDGET.warmP95Ms + 1, coldStartMs: BUDGET.coldStartMs + 1, rssMb: BUDGET.rssMb + 1, indexToMarkdown: BUDGET.indexToMarkdown + 0.1 };
  for (const key of Object.keys(over)) {
    const v = verdict({ ...GOOD, [key]: over[key] });
    assert.equal(v.filter((x) => !x.pass).length, 1, `${key} alone should fail exactly one line`);
  }
});

test('a measurement exactly at the limit passes', () => {
  assert.ok(verdict({ ...GOOD, warmP95Ms: BUDGET.warmP95Ms }).every((x) => x.pass));
});

test('percentile of an empty list is NaN, so an empty measurement cannot look like a pass', () => {
  assert.ok(Number.isNaN(percentile([], 95)));
  assert.equal(verdict({ ...GOOD, warmP95Ms: NaN }).find((x) => x.name.startsWith('warm')).pass, false);
});
