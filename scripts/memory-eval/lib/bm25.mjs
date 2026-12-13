// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Plain BM25 over an in-memory corpus: the "smart grep" baseline every other backend must beat.
// Same formula and defaults as the first experiment (k1 = 1.5, b = 0.75, idf with +1 inside the log)
// so that its numbers stay comparable.

import { tokenize } from './tokenize.mjs';

export class Bm25Index {
  /** @param {Iterable<[string, string]>} docs  [path, text] pairs */
  constructor(docs, { k1 = 1.5, b = 0.75 } = {}) {
    this.k1 = k1;
    this.b = b;
    this.paths = [];
    this.tf = [];
    this.len = [];
    this.df = new Map();
    for (const [path, text] of docs) {
      const counts = new Map();
      let n = 0;
      for (const w of tokenize(text)) {
        counts.set(w, (counts.get(w) || 0) + 1);
        n++;
      }
      this.paths.push(path);
      this.tf.push(counts);
      this.len.push(n);
      for (const w of counts.keys()) this.df.set(w, (this.df.get(w) || 0) + 1);
    }
    this.N = this.paths.length;
    this.avg = this.len.reduce((a, c) => a + c, 0) / Math.max(1, this.N);
  }

  /** @returns {{path: string, score: number}[]} best first */
  search(query, k = 50) {
    const qs = tokenize(query);
    const scored = [];
    for (let i = 0; i < this.N; i++) {
      const counts = this.tf[i];
      let s = 0;
      for (const w of qs) {
        const tf = counts.get(w);
        if (!tf) continue;
        const df = this.df.get(w);
        const idf = Math.log(1 + (this.N - df + 0.5) / (df + 0.5));
        s += (idf * tf * (this.k1 + 1)) / (tf + this.k1 * (1 - this.b + (this.b * this.len[i]) / this.avg));
      }
      if (s > 0) scored.push([i, s]);
    }
    scored.sort((x, y) => y[1] - x[1]);
    return scored.slice(0, k).map(([i, score]) => ({ path: this.paths[i], score }));
  }
}
