// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// The systems under comparison. Each backend is `async (question) => rankedPaths`, best first. Specs:
//   bm25                          lexical baseline
//   dense:<model>                 one vector per document from an Ollama embedding model
//   hybrid:bm25+dense:<model>     reciprocal rank fusion of the two (k = 60)
//   memory-http:<url of /mcp>     the shared memory service as an agent reaches it (sends the service token)
//   memory:<module.mjs>           any backend implementing docs/memory-contract.md (needs ctx.memoryVault)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Bm25Index } from './bm25.mjs';
import { isIdentifierLookup } from '../../memory-core/tier0/route.mjs';
import { clientAuthHeaders } from '../../memory-core/auth-token.mjs';
import { buildDense, normalize } from './vectors.mjs';
import { embed, DEFAULT_OLLAMA_URL } from './ollama.mjs';

/** Reciprocal rank fusion of ranked path lists. */
export function rrf(lists, { k = 60, limit = 50 } = {}) {
  const score = new Map();
  for (const list of lists) list.forEach((p, i) => score.set(p, (score.get(p) || 0) + 1 / (k + i + 1)));
  return [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([p]) => p);
}

/**
 * @param {string[]} specs
 * @param {{docs: {path: string, text: string, embedText: string}[], questions: {text: string}[], ollamaUrl?: string,
 *          cacheDir?: string, memoryVault?: string, log?: (s: string) => void}} ctx
 * @returns {Promise<Map<string, (q: {text: string}) => Promise<string[]>>>}
 */
export async function createBackends(specs, ctx) {
  const log = ctx.log || (() => {});
  const ollamaUrl = ctx.ollamaUrl || DEFAULT_OLLAMA_URL;
  const bm25 = new Bm25Index(ctx.docs.map((d) => [d.path, d.text]));
  const denseByModel = new Map();

  async function dense(model) {
    if (denseByModel.has(model)) return denseByModel.get(model);
    log(`[dense:${model}] indexing ${ctx.docs.length} documents (cached vectors are reused)`);
    const index = await buildDense({
      model,
      docs: ctx.docs,
      cacheDir: ctx.cacheDir,
      ollamaUrl,
      onProgress: (done, total) => log(`[dense:${model}] embedded ${done}/${total}`),
    });
    log(`[dense:${model}] ${index.embedded} embedded, ${index.cached} from cache, dim ${index.dim}`);
    const texts = [...new Set(ctx.questions.map((q) => q.text))];
    const vecs = await embed(model, texts, { url: ollamaUrl });
    const qvec = new Map(texts.map((t, i) => [t, normalize(vecs[i])]));
    const entry = { search: (q, k = 50) => index.search(qvec.get(q.text), k) };
    denseByModel.set(model, entry);
    return entry;
  }

  const out = new Map();
  for (const spec of specs) {
    if (spec === 'bm25') {
      out.set(spec, async (q) => bm25.search(q.text, 50).map((r) => r.path));
    } else if (spec.startsWith('dense:')) {
      const d = await dense(spec.slice('dense:'.length));
      out.set(spec, async (q) => d.search(q));
    } else if (spec.startsWith('hybrid:bm25+dense:')) {
      const d = await dense(spec.slice('hybrid:bm25+dense:'.length));
      out.set(spec, async (q) => rrf([bm25.search(q.text, 50).map((r) => r.path), d.search(q)]));
    } else if (spec.startsWith('route-hybrid:') || spec.startsWith('route-dense:')) {
      // Identifier lookups go to keyword search; the rest to a blend (route-hybrid) or to vectors alone (route-dense).
      const [kind, model] = [spec.slice(0, spec.indexOf(':')), spec.slice(spec.indexOf(':') + 1)];
      const d = await dense(model);
      out.set(spec, async (q) => {
        const kw = bm25.search(q.text, 50).map((r) => r.path);
        if (isIdentifierLookup(q.text)) return kw;
        return kind === 'route-dense' ? d.search(q) : rrf([kw, d.search(q)]);
      });
    } else if (spec.startsWith('memory:')) {
      // Any backend that implements docs/memory-contract.md, loaded from a module path: memory:<module.mjs>[#<model>].
      // The optional model is passed to the backend as `model`. After reindex, wait for background vector work to
      // finish (index_staleness.pending_vectors) so the measurement is of a finished index.
      if (!ctx.memoryVault) throw new Error(`${spec} needs --memory-vault (the markdown directory the backend indexes)`);
      const [modulePath, model] = spec.slice('memory:'.length).split('#');
      const mod = await import(pathToFileURL(path.resolve(modulePath)).href);
      const backend = await mod.createBackend({ vaultRoot: ctx.memoryVault, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mg-eval-memory-')), ...(model ? { model } : {}) });
      log(`[${spec}] reindex: ${JSON.stringify(await backend.reindex({ full: true }))}`);
      const t0 = Date.now();
      for (let pending = (await backend.capabilities()).index_staleness?.pending_vectors ?? 0; pending > 0; pending = (await backend.capabilities()).index_staleness?.pending_vectors ?? 0) {
        log(`[${spec}] ${pending} vectors pending after ${Math.round((Date.now() - t0) / 1000)} s`);
        await new Promise((r) => setTimeout(r, 5000));
      }
      if (t0 && Date.now() - t0 > 1000) log(`[${spec}] vectors ready after ${Math.round((Date.now() - t0) / 1000)} s`);
      out.set(spec, async (q) => (await backend.search(q.text, { limit: 50 })).map((x) => x.path));
    } else if (spec.startsWith('memory-http:')) {
      // The shared memory service as agents reach it: memory-http:<url of /mcp>. It must already be running and indexed.
      const url = spec.slice('memory-http:'.length);
      out.set(spec, async (q) => {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...clientAuthHeaders() }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'memory_search', arguments: { query: q.text, limit: 50 } } }) }); // plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, E5): the shared service asks for its token now, so the measurement sends it
        if (!res.ok) throw new Error(`${spec} answered HTTP ${res.status}`);
        const reply = await res.json();
        if (reply.error || reply.result?.isError) throw new Error(`${spec}: ${reply.error?.message || reply.result?.content?.[0]?.text}`);
        return JSON.parse(reply.result.content[0].text).map((x) => x.path);
      });
    } else {
      throw new Error(`unknown backend spec: ${spec}`);
    }
  }
  return out;
}
