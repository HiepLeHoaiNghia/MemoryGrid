// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3). living-docs-exempt — benchmark tooling.
// Turns what a system returned for each question into the numbers of the table. Pure: no system is started here.
import { bootstrapCI, firstRelevantRank, hitAt, reciprocalRank } from '../../lib/metrics.mjs';

/** Keep the first occurrence of each path: a tool that returns several chunks of one note counts that note once, at its best rank. */
export const dedupe = (paths) => [...new Set(paths)];

/**
 * @param {{id: string, path: string}[]} questions  answerable questions with the page that answers each
 * @param {Map<string, string[]>} ranked            question id -> paths returned, best first
 */
export function scoreAnswerable(questions, ranked) {
  const rows = questions.map((q) => {
    const rank = firstRelevantRank(dedupe(ranked.get(q.id) ?? []), (p) => (p === q.path ? 1 : 0));
    return { id: q.id, rank, h1: hitAt(rank, 1), h5: hitAt(rank, 5), rr: reciprocalRank(rank) };
  });
  const ci = (key) => bootstrapCI(rows.map((r) => r[key]), { seed: 7 });
  return { n: rows.length, hit1: ci('h1'), hit5: ci('h5'), mrr: ci('rr'), rows };
}

/** The share of unanswerable questions for which the system still returned at least one note. A lower share is better; 0 is a clean "no". */
export function scoreUnanswerable(questions, ranked) {
  const returned = questions.map((q) => (ranked.get(q.id) ?? []).length > 0 ? 1 : 0);
  return { n: questions.length, returnsSomething: bootstrapCI(returned, { seed: 7 }), rows: questions.map((q, i) => ({ id: q.id, returned: returned[i] === 1 })) };
}

export const pct = (x) => `${(x * 100).toFixed(1)}%`;
export const withCi = (c, f = pct) => `${f(c.mean)} (${f(c.lo)} to ${f(c.hi)})`;
