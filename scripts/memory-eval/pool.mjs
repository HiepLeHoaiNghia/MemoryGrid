#!/usr/bin/env node
// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Pooled candidates for relevance judging (the TREC method). For every question, take the top-N documents
// from several different systems and merge them into one pool, so that judging is not tied to any single
// system and a system that finds a relevant document nobody else found is not penalised. The judge
// (a person or a model that did not write the question) marks each pooled document; documents outside
// the pool are treated as not relevant.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadCorpus, excludeFromRoot } from './lib/corpus.mjs';
import { createBackends } from './lib/backends.mjs';
import { DEFAULT_CACHE_DIR } from './lib/vectors.mjs';

const { values: a } = parseArgs({
  options: {
    root: { type: 'string' }, questions: { type: 'string' }, backends: { type: 'string' }, out: { type: 'string' },
    depth: { type: 'string' }, 'head-chars': { type: 'string' }, 'ollama-url': { type: 'string' }, 'cache-dir': { type: 'string' },
    exclude: { type: 'string', multiple: true }, help: { type: 'boolean' },
  },
});

if (a.help || !a.questions || !a.backends || !a.out) {
  console.log(`usage: node scripts/memory-eval/pool.mjs --questions <candidates.jsonl> --backends <list> --out <pool.jsonl>
         [--root <vault>] [--depth 10] [--head-chars 2500] [--ollama-url <url>] [--cache-dir <dir>]
         [--exclude <path>]...
  questions: JSONL rows {id, text, ...}; backends: as in run.mjs; depth: documents taken from each backend per question.`);
  process.exit(a.help ? 0 : 2);
}

const root = path.resolve(a.root || process.env.MG_VAULT_ROOT || process.cwd());
const depth = Number(a.depth || 10);
const headChars = Number(a['head-chars'] || 2500);
const log = (s) => console.error(s);

const questions = fs.readFileSync(path.resolve(a.questions), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const docs = loadCorpus(root, { exclude: excludeFromRoot(root, [a.questions, a.out, ...(a.exclude || [])]) });
const byPath = new Map(docs.map((d) => [d.path, d]));
log(`root ${root}: ${docs.length} files, ${questions.length} questions`);

const specs = a.backends.split(',').map((s) => s.trim()).filter(Boolean);
const backends = await createBackends(specs, {
  docs, questions, ollamaUrl: a['ollama-url'], cacheDir: a['cache-dir'] || DEFAULT_CACHE_DIR,
  log,
});

fs.mkdirSync(path.dirname(path.resolve(a.out)), { recursive: true });
const lines = [];
let failures = 0;
for (const q of questions) {
  const pool = new Map();
  for (const [name, search] of backends) {
    let ranked = [];
    try {
      ranked = await search(q);
    } catch (e) {
      failures++;
      if (failures === 1) log(`[${name}] search failed for ${q.id}: ${e.message}`);
    }
    ranked.slice(0, depth).forEach((p, i) => {
      if (!byPath.has(p)) return;
      const e = pool.get(p) || { path: p, systems: [], bestRank: Infinity };
      e.systems.push(name);
      e.bestRank = Math.min(e.bestRank, i + 1);
      pool.set(p, e);
    });
  }
  const candidates = [...pool.values()]
    .sort((x, y) => y.systems.length - x.systems.length || x.bestRank - y.bestRank)
    .map((e) => ({ ...e, head: byPath.get(e.path).text.slice(0, headChars) }));
  lines.push(JSON.stringify({ id: q.id, text: q.text, lang: q.lang, original: q.original, candidates }));
}
fs.writeFileSync(path.resolve(a.out), `${lines.join('\n')}\n`);
const sizes = lines.map((l) => JSON.parse(l).candidates.length);
log(`wrote ${a.out}: ${lines.length} questions, pool size min/avg/max = ${Math.min(...sizes)}/${(sizes.reduce((x, y) => x + y, 0) / sizes.length).toFixed(1)}/${Math.max(...sizes)}`);
if (failures) log(`WARNING: ${failures} backend searches failed`);
