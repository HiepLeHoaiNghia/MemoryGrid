// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C2): say how a result matched, on a scale that means the same in every search mode.
// living-docs-exempt — module of scripts/memory-core; documented in docs/memory-contract.md next to the MCP tool.
//
// Measured 2026-12-01: the score is 2.81 in keyword mode and 0.016 to 0.033 in hybrid mode, so an agent cannot read "is this note what I looked for". The
// score is left as it is (it ranks within one answer). Each result also gets two fields that do not depend on the mode:
//   match     "words"    at least one word of the query is in the result's path or snippet;
//             "meaning"  none is: the note came up because the model found it close in meaning (or, in keyword mode, through a stem or a different spelling)
//   coverage  the share of the query's distinct words (3+ letters) that appear in the path or snippet shown, 0 to 1; null when the query has none to count
// "In the snippet shown" is the limit: a word further down the note is not seen, so coverage can understate. It is a hint to read the note, not a verdict.
import { wordsOf } from './capture-guard.mjs';

const hayWords = (r) => wordsOf(`${r?.path ?? ''} ${r?.snippet ?? ''}`);

export function describeMatch(query, result) {
  const want = wordsOf(query);
  if (!want.size) return { match: 'words', coverage: null };
  const have = hayWords(result);
  let hit = 0;
  for (const w of want) if (have.has(w)) hit++;
  return { match: hit > 0 ? 'words' : 'meaning', coverage: Math.round((hit / want.size) * 100) / 100 };
}

export const describeMatches = (query, results) => (Array.isArray(results) ? results.map((r) => ({ ...r, ...describeMatch(query, r) })) : results);
