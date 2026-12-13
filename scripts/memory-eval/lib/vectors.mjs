// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Dense index with an on-disk cache. Embedding the first experiment's 7,464 files took 379 seconds with
// bge-m3, so a run must not repeat it: vectors are cached per model, keyed by a content hash of the
// text that was embedded, and only changed or new documents are sent to the model again. Progress is
// saved every few hundred documents so an interrupted run resumes instead of starting over.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { embed, DEFAULT_OLLAMA_URL } from './ollama.mjs';

export const DEFAULT_CACHE_DIR = process.env.MG_EVAL_CACHE || path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'mg-memory-eval');

const sha = (s) => createHash('sha1').update(s).digest('hex').slice(0, 16);

export function normalize(v) {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

function loadCache(idxFile, binFile) {
  const have = new Map();
  if (!fs.existsSync(idxFile) || !fs.existsSync(binFile)) return { have, dim: 0 };
  try {
    const idx = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
    const buf = fs.readFileSync(binFile);
    const all = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    if (all.length !== idx.items.length * idx.dim) return { have, dim: 0 };
    idx.items.forEach((it, i) => have.set(it.path, { hash: it.hash, vec: all.subarray(i * idx.dim, (i + 1) * idx.dim) }));
    return { have, dim: idx.dim };
  } catch {
    return { have, dim: 0 };
  }
}

function saveCache(idxFile, binFile, have, dim) {
  const items = [...have.entries()];
  const matrix = new Float32Array(items.length * dim);
  items.forEach(([, v], i) => matrix.set(v.vec, i * dim));
  fs.writeFileSync(binFile, Buffer.from(matrix.buffer));
  fs.writeFileSync(idxFile, JSON.stringify({ dim, items: items.map(([p, v]) => ({ path: p, hash: v.hash })) }));
}

/**
 * @param {{path: string, embedText: string}[]} docs
 * @returns {Promise<{model: string, dim: number, paths: string[], embedded: number, cached: number, search: (q: Float32Array, k?: number) => string[]}>}
 */
export async function buildDense({ model, docs, cacheDir = DEFAULT_CACHE_DIR, ollamaUrl = DEFAULT_OLLAMA_URL, batch = 16, saveEvery = 400, onProgress = () => {} }) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const key = model.replace(/[^\w.-]/g, '_');
  const idxFile = path.join(cacheDir, `${key}.index.json`);
  const binFile = path.join(cacheDir, `${key}.f32`);
  const loaded = loadCache(idxFile, binFile);
  const have = loaded.have;
  let dim = loaded.dim;

  const hashes = docs.map((d) => sha(d.embedText));
  const need = [];
  docs.forEach((d, i) => {
    const prev = have.get(d.path);
    if (!prev || prev.hash !== hashes[i]) need.push(i);
  });

  for (let s = 0; s < need.length; s += saveEvery) {
    const chunk = need.slice(s, s + saveEvery);
    const vecs = await embed(model, chunk.map((i) => docs[i].embedText), { url: ollamaUrl, batch });
    if (dim === 0) dim = vecs[0].length;
    chunk.forEach((i, j) => have.set(docs[i].path, { hash: hashes[i], vec: normalize(vecs[j]) }));
    saveCache(idxFile, binFile, have, dim);
    onProgress(Math.min(s + chunk.length, need.length), need.length);
  }

  const paths = docs.map((d) => d.path);
  const matrix = new Float32Array(paths.length * dim);
  paths.forEach((p, i) => matrix.set(have.get(p).vec, i * dim));

  return {
    model,
    dim,
    paths,
    embedded: need.length,
    cached: docs.length - need.length,
    /** Highest cosine similarity between the (normalised) query and any document. */
    topScore(q) {
      let best = -1;
      for (let i = 0; i < paths.length; i++) {
        let s = 0;
        const off = i * dim;
        for (let j = 0; j < dim; j++) s += matrix[off + j] * q[j];
        if (s > best) best = s;
      }
      return best;
    },
    /** Cosine similarity between the (normalised) query and every document, in `paths` order. */
    scores(q) {
      const out = new Float32Array(paths.length);
      for (let i = 0; i < paths.length; i++) {
        let s = 0;
        const off = i * dim;
        for (let j = 0; j < dim; j++) s += matrix[off + j] * q[j];
        out[i] = s;
      }
      return out;
    },
    search(q, k = 50) {
      const n = paths.length;
      const scores = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        const off = i * dim;
        for (let j = 0; j < dim; j++) s += matrix[off + j] * q[j];
        scores[i] = s;
      }
      return Array.from({ length: n }, (_, i) => i)
        .sort((a, b) => scores[b] - scores[a])
        .slice(0, k)
        .map((i) => paths[i]);
    },
  };
}
