// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
import test from 'node:test';
import assert from 'node:assert/strict';
import { firstRelevantRank, hitAt, reciprocalRank, ndcgAt, bootstrapCI, pairedDiffCI } from '../lib/metrics.mjs';

const rel = (set) => (p) => (set.has(p) ? 1 : 0);

test('rank is 1-based, and null when no relevant document is returned', () => {
  assert.equal(firstRelevantRank(['x', 'y', 'a'], rel(new Set(['a']))), 3);
  assert.equal(firstRelevantRank(['x', 'y'], rel(new Set(['a']))), null);
  assert.equal(reciprocalRank(null), 0);
  assert.equal(reciprocalRank(4), 0.25);
  assert.equal(hitAt(5, 5), 1);
  assert.equal(hitAt(6, 5), 0);
  assert.equal(hitAt(null, 10), 0);
});

test('nDCG is 1 for the ideal order and drops when the best document is pushed down', () => {
  const grade = (p) => ({ a: 3, b: 1 })[p] ?? 0;
  const ideal = ndcgAt(['a', 'b', 'x'], grade, [3, 1], 10);
  const worse = ndcgAt(['x', 'b', 'a'], grade, [3, 1], 10);
  assert.equal(ideal, 1);
  assert.ok(worse > 0 && worse < ideal, `expected 0 < ${worse} < 1`);
  assert.equal(ndcgAt(['x', 'y'], grade, [3, 1], 10), 0);
});

test('a question with no relevant documents scores 0, never NaN', () => {
  assert.equal(ndcgAt(['x'], () => 0, [], 10), 0);
  assert.deepEqual(bootstrapCI([]), { mean: 0, lo: 0, hi: 0 });
});

test('bootstrap interval is reproducible and brackets the mean', () => {
  const xs = [1, 0, 1, 1, 0, 0, 1, 0, 1, 1, 0, 1];
  const a = bootstrapCI(xs);
  const b = bootstrapCI(xs);
  assert.deepEqual(a, b);
  assert.ok(a.lo <= a.mean && a.mean <= a.hi);
  assert.ok(a.hi - a.lo > 0, 'a mixed sample must have a non-zero interval');
});

test('paired difference excludes zero when one system always wins, includes it for identical systems', () => {
  const winner = Array(20).fill(1);
  const loser = Array(20).fill(0);
  const d = pairedDiffCI(winner, loser);
  assert.ok(d.lo > 0, `interval ${d.lo}..${d.hi} should be above zero`);
  const same = pairedDiffCI(winner, winner);
  assert.equal(same.lo, 0);
  assert.equal(same.hi, 0);
});

test('paired samples of different length are rejected rather than silently truncated', () => {
  assert.throws(() => pairedDiffCI([1, 2], [1]), /same length/);
});
