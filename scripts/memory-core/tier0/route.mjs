// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 3/5, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Which way to search. Measured on this vault (plans/261115-memory-core-contract-and-tier0/reports/phase2-3-results.md):
//  - a full-sentence question is found best by meaning (vector): hit@5 0.869 against 0.545 for keyword;
//  - an identifier lookup ("prefer-grep-search", "mg_doctor_check") is found best by the words themselves:
//    hit@5 0.850 for keyword, 0.575 for vector, 0.688 for a fixed blend of the two.
// So an identifier lookup goes to keyword search alone, and everything else gets the blend.
//
// The rule looks at the whole query. A first version sent anything that contained an identifier to keyword search and
// lost to the plain blend on real questions, because a long question that merely mentions `old_value` is still a
// question. Plain short words ("doctor") are deliberately NOT routed to keyword: that would lose the match by meaning
// ("physician"), and no measurement of plain one-word queries exists yet.

const IDENT = /[A-Za-z][A-Za-z0-9]*[-_][A-Za-z0-9]+/;

/** True for a query that names a thing: an identifier-like token in a query of at most 6 words. */
export function isIdentifierLookup(text) {
  const t = String(text).trim();
  if (t === '') return false;
  return IDENT.test(t) && t.split(/\s+/).length <= 6;
}
