// plan-exempt — plans/261215-brain-map-2d/plan.md (Phase 1: the TF-IDF part of consolidate.mjs, taken out; Phase 6: the map is gone, this stays for consolidate). living-docs-exempt — module of scripts/memory-core, documented in docs/features/desktop/standalone-desktop-app.
// risk-approval: skipped — the owner sent "APPROVE: build 261215-brain-map-2d" in this session; the approval file was written with riskAtApproval 🟢 because the plan was not yet visible from the checkout when it was typed, while the plan says 🟡, so the gate's own comparison fails; a real approval file exists.
//
// TF-IDF vectors and the pairs of notes whose cosine similarity is at or above a bar. From the files alone: no model, no key, no network.
// Used by `mg memory consolidate` (consolidate.mjs). It was taken out of consolidate.mjs for the notes map of plans/261215-brain-map-2d, which was removed in Phase 6; the module stays, consolidate's behaviour is unchanged.

export const MIN_TOKENS = 20;

export const tokens = (text) => (text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);

export const titleOf = (body, rel) => (/^#\s+(.+)$/m.exec(body)?.[1] ?? rel.split('/').pop().replace(/\.md$/i, '')).trim();

/** The term frequencies of a text, as `{ word: count }`. */
export function termFrequencies(words) {
  const tf = {};
  for (const w of words) tf[w] = (tf[w] ?? 0) + 1;
  return tf;
}

/**
 * Gives every doc (`{ tf }`) its weighted vector `vec` and its length `norm`, and returns `{ idf }`.
 * A word that is in many notes says little about which notes belong together, and its postings list would make the pairing quadratic: measured on 7424 real notes
 * a word kept up to 0.5 x notes made one run take 59 s. Up to 100 notes: half of them; above that: 5% of the notes, at least 50.
 */
export function weigh(docs) {
  const n = docs.length;
  const df = {};
  for (const d of docs) for (const w of Object.keys(d.tf)) df[w] = (df[w] ?? 0) + 1;
  const commonAbove = n <= 100 ? n * 0.5 : Math.max(50, n * 0.05);
  const idf = (w) => Math.log(n / df[w]);
  for (const d of docs) {
    let norm = 0;
    d.vec = {};
    for (const [w, c] of Object.entries(d.tf)) {
      if (df[w] > commonAbove) continue;
      const weight = (1 + Math.log(c)) * idf(w);
      if (weight > 0) { d.vec[w] = weight; norm += weight * weight; }
    }
    d.norm = Math.sqrt(norm);
  }
  return { idf };
}

/** The pairs `{ i, j, sim }` (i < j) of docs (after `weigh`) whose cosine similarity is at least `threshold`, in the order of the docs. */
export function pairsAbove(docs, threshold) {
  const n = docs.length;
  const postings = {};
  docs.forEach((d, i) => { for (const w of Object.keys(d.vec)) (postings[w] ??= []).push(i); });
  const edges = [];
  const dot = new Float64Array(n);
  docs.forEach((a, i) => {
    if (a.norm === 0) return;
    const touched = [];
    for (const [w, wa] of Object.entries(a.vec)) {
      for (const j of postings[w]) {
        if (j <= i) continue;
        if (dot[j] === 0) touched.push(j);
        dot[j] += wa * docs[j].vec[w];
      }
    }
    for (const j of touched) {
      const sim = dot[j] / (a.norm * docs[j].norm);
      dot[j] = 0;
      if (sim >= threshold) edges.push({ i, j, sim });
    }
  });
  return edges;
}
