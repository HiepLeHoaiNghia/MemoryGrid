// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3). living-docs-exempt — test of benchmark tooling.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dedupe, scoreAnswerable, scoreUnanswerable } from '../benchmark/lib/score.mjs';

const qs = [{ id: 'a', path: 'x.md' }, { id: 'b', path: 'y.md' }, { id: 'c', path: 'z.md' }, { id: 'd', path: 'w.md' }];

test('several chunks of one note count that note once, at its best rank', () => {
  assert.deepEqual(dedupe(['p.md', 'p.md', 'q.md', 'p.md']), ['p.md', 'q.md']);
  const s = scoreAnswerable([qs[0]], new Map([['a', ['p.md', 'p.md', 'p.md', 'p.md', 'p.md', 'x.md']]]));
  assert.equal(s.rows[0].rank, 2, 'x.md is the second note, not the sixth result');
  assert.equal(s.rows[0].h1, 0);
  assert.equal(s.rows[0].h5, 1);
});

test('hit@1, hit@5 and MRR are the plain means, and an answer that is missing or absent scores 0', () => {
  const ranked = new Map([['a', ['x.md']], ['b', ['q.md', 'r.md', 'y.md']], ['c', ['m.md', 'n.md', 'o.md', 'p.md', 'q.md', 'r.md', 'z.md']] /* d: nothing returned */]);
  const s = scoreAnswerable(qs, ranked);
  assert.equal(s.hit1.mean, 1 / 4);
  assert.equal(s.hit5.mean, 2 / 4);
  assert.ok(Math.abs(s.mrr.mean - (1 + 1 / 3 + 1 / 7 + 0) / 4) < 1e-12);
  assert.ok(s.mrr.lo <= s.mrr.mean && s.mrr.mean <= s.mrr.hi);
});

test('for unanswerable questions a system that returns nothing scores 0, and any result at all counts as returning something', () => {
  const u = [{ id: 'u1' }, { id: 'u2' }, { id: 'u3' }];
  const s = scoreUnanswerable(u, new Map([['u1', []], ['u2', ['a.md']], ['u3', ['a.md', 'b.md']]]));
  assert.equal(s.returnsSomething.mean, 2 / 3);
  assert.deepEqual(s.rows.map((r) => r.returned), [false, true, true]);
  assert.equal(scoreUnanswerable(u, new Map()).returnsSomething.mean, 0);
});
