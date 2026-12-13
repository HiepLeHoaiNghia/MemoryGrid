// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 3/5, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Tier-0 with a semantic layer backed by a local Ollama server. Same backend as ./index.mjs; this file only supplies the
// embedder. The model comes from MG_MEMORY_EMBED_MODEL (default bge-m3) and the server from OLLAMA_URL.
//
// `minScore` per model is measured, not guessed: scripts/memory-eval/calibrate.mjs on 99 real questions and 12 queries
// with no answer in the vault keeps 96% of the real questions and rejects the no-answer queries (100% for these four
// models except arctic-embed2, 75%). See plans/261115-memory-core-contract-and-tier0/reports/calibration.md. A model
// that is not in the table has no measured floor, so it gets none and a nonsense query will return its nearest notes.

import { createBackend as createTier0 } from './index.mjs';

export const MODELS = {
  // `minScoreShort` (queries of up to 3 words) is supported but no model has one: the rule fixed in plans/261116-memory-core-followup
  // (scripts/memory-eval/short-floor.mjs, measured on the tier-0 index itself) found no lower floor that keeps no-answer queries
  // below 5%. An earlier run on the evaluation harness's vectors suggested 0.52 for bge-m3; the service measured end to end let 10%
  // of no-answer queries through at that floor, because the harness embeds a different text per note. Floors must be measured
  // on the backend's own vectors. See reports/short-floor-result-tier0.md.
  'bge-m3': { minScore: 0.557, multilingual: true },
  'granite-embedding:278m': { minScore: 0.707, multilingual: true },
  'snowflake-arctic-embed2': { minScore: 0.411, multilingual: true },
  embeddinggemma: { minScore: 0.477, multilingual: true },
};

export function ollamaEmbedder({ model, url = process.env.OLLAMA_URL || 'http://127.0.0.1:11434', timeoutMs = 300_000 }) {
  const known = MODELS[model] || { multilingual: false };
  return {
    model,
    multilingual: known.multilingual,
    ...(known.minScore === undefined ? {} : { minScore: known.minScore }),
    ...(known.minScoreShort === undefined ? {} : { minScoreShort: known.minScoreShort }),
    async embed(texts) {
      const res = await fetch(`${url}/api/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: texts }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`ollama embed ${model}: HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
      const body = await res.json();
      if (!Array.isArray(body.embeddings) || body.embeddings.length !== texts.length) throw new Error(`ollama embed ${model}: unexpected response`);
      return body.embeddings;
    },
  };
}

export function createBackend({ vaultRoot, dataDir, model = process.env.MG_MEMORY_EMBED_MODEL || 'bge-m3', url, autoEmbed }) {
  return createTier0({ vaultRoot, dataDir, embedder: ollamaEmbedder({ model, url }), autoEmbed });
}
