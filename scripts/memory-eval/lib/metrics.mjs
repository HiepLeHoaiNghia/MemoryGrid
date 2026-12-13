// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Retrieval metrics and bootstrap confidence intervals. The first experiment reported point values on
// 19 questions with no uncertainty; every number from this harness carries a 95% interval so a
// difference that is inside the noise is visible as such.

/** 1-based rank of the first relevant path, or null. `gradeOf(path)` returns a grade > 0 when relevant. */
export function firstRelevantRank(ranked, gradeOf) {
  for (let i = 0; i < ranked.length; i++) if (gradeOf(ranked[i]) > 0) return i + 1;
  return null;
}

export const hitAt = (rank, k) => (rank !== null && rank <= k ? 1 : 0);
export const reciprocalRank = (rank) => (rank === null ? 0 : 1 / rank);

/** nDCG@k with graded relevance; `allGrades` are the grades of every relevant document for the question. */
export function ndcgAt(ranked, gradeOf, allGrades, k = 10) {
  const dcg = (grades) => grades.reduce((acc, g, i) => acc + (2 ** g - 1) / Math.log2(i + 2), 0);
  const got = ranked.slice(0, k).map((p) => gradeOf(p));
  const ideal = [...allGrades].sort((a, b) => b - a).slice(0, k);
  const denom = dcg(ideal);
  return denom === 0 ? 0 : dcg(got) / denom;
}

/** Small seeded PRNG so intervals are reproducible run to run. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mean = (xs) => xs.reduce((a, c) => a + c, 0) / (xs.length || 1);

/** Percentile bootstrap of the mean. Returns {mean, lo, hi}. */
export function bootstrapCI(values, { iters = 2000, seed = 1, alpha = 0.05 } = {}) {
  const n = values.length;
  if (n === 0) return { mean: 0, lo: 0, hi: 0 };
  const rand = mulberry32(seed);
  const means = [];
  for (let it = 0; it < iters; it++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += values[Math.floor(rand() * n)];
    means.push(s / n);
  }
  means.sort((x, y) => x - y);
  return {
    mean: mean(values),
    lo: means[Math.floor((alpha / 2) * iters)],
    hi: means[Math.min(iters - 1, Math.floor((1 - alpha / 2) * iters))],
  };
}

/** Paired bootstrap of mean(a - b) over the same questions: is system a really better than b? */
export function pairedDiffCI(a, b, opts = {}) {
  if (a.length !== b.length) throw new Error('paired samples must have the same length');
  return bootstrapCI(a.map((x, i) => x - b[i]), opts);
}
