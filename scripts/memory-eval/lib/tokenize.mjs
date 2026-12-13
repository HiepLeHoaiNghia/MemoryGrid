// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Unicode-aware tokenizer shared by the lexical baseline. `\w` in JavaScript is ASCII-only, which
// would split Vietnamese words at every diacritic, so words are matched with Unicode property
// escapes instead. Text is NFC-normalised first so a decomposed "ế" counts as one letter.

const WORD = /[\p{L}\p{N}_]+/gu;

/** Lowercased tokens of at least `minLen` code points. */
export function tokenize(text, minLen = 3) {
  const out = [];
  for (const m of String(text).normalize('NFC').toLowerCase().matchAll(WORD)) {
    if ([...m[0]].length >= minLen) out.push(m[0]);
  }
  return out;
}
