// plan: plans/261116-memory-core-followup/plan.md (Phase 5, approved: APPROVE: build 261116-memory-core-followup)
//
// The vectors a tier-0 backend actually searches, read from its own index file. A similarity floor has to be measured on these:
// the evaluation harness embeds a different text per note (file name plus the first characters; tier-0 adds the heading), so
// cosines from the harness's vectors do not carry over. A floor calibrated on the wrong vectors let 10% of no-answer queries
// through when the service was measured end to end.

import { DatabaseSync } from 'node:sqlite';

/**
 * @param {string} indexFile  path of a tier-0 `index.sqlite`
 * @param {string} model      embedding model whose vectors to load
 * @returns {{paths: string[], scores: (q: Float32Array) => Float32Array}}  `q` must be unit length, like the stored vectors
 */
export function loadTier0Vectors(indexFile, model) {
  const db = new DatabaseSync(indexFile, { readOnly: true });
  try {
    const rows = db.prepare('select path, dim, vec from vecs where model = ? order by path').all(model);
    if (rows.length === 0) throw new Error(`no vectors for model ${model} in ${indexFile}`);
    const paths = rows.map((r) => r.path);
    const vecs = rows.map((r) => new Float32Array(r.vec.buffer.slice(r.vec.byteOffset, r.vec.byteOffset + r.dim * 4)));
    return {
      paths,
      scores(q) {
        const out = new Float32Array(paths.length);
        for (let i = 0; i < vecs.length; i++) {
          const v = vecs[i];
          if (v.length !== q.length) continue;
          let s = 0;
          for (let j = 0; j < v.length; j++) s += v[j] * q[j];
          out[i] = s;
        }
        return out;
      },
    };
  } finally {
    db.close();
  }
}
