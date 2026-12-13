#!/usr/bin/env node
// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Retrieval eval: run a question set against several backends and report hit@k, MRR and nDCG@10,
// each with a 95% bootstrap interval, plus a paired comparison against a baseline. See README.md.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadCorpus, excludeFromRoot } from './lib/corpus.mjs';
import { loadDataset, gradeOf, allGrades, isAnswerable } from './lib/dataset.mjs';
import { createBackends } from './lib/backends.mjs';
import { firstRelevantRank, hitAt, reciprocalRank, ndcgAt, bootstrapCI, pairedDiffCI } from './lib/metrics.mjs';
import { DEFAULT_CACHE_DIR } from './lib/vectors.mjs';
import { DEFAULT_OLLAMA_URL } from './lib/ollama.mjs';

const USAGE = `usage: node scripts/memory-eval/run.mjs --dataset <file.json|jsonl> --backends <list> [options]

  --root <dir>            vault to search (default: $MG_VAULT_ROOT, else the current directory)
  --dataset <file>        questions: judged {relevant:[{path,grade}]} or legacy {gold:[substring]}
  --backends <list>       comma list of: bm25, dense:<model>, hybrid:bm25+dense:<model>, route-hybrid:<model>, memory-http:<url of /mcp>, memory:<module.mjs>
  --baseline <spec>       backend the paired comparison is made against (default: bm25 if present, else the first)
  --out <file.json>       also write per-question ranks and metrics as JSON
  --embed-chars <n>       characters of each document that a dense backend embeds (default 1200)
  --ollama-url <url>      Ollama server (default $OLLAMA_URL or ${DEFAULT_OLLAMA_URL})
  --cache-dir <dir>       vector cache (default ${DEFAULT_CACHE_DIR})
  --memory-vault <dir>    markdown directory a memory:<module.mjs> backend indexes (keep the question files out of it)
  --iters <n>             bootstrap resamples (default 2000)
  --exclude <path>        file or directory kept out of the corpus, repeatable. The dataset and the --out file are always excluded:
                          a question set inside the corpus quotes the questions, so every system would find it first
  --per-question          print the rank each backend gave every question`;

const { values: a } = parseArgs({
  options: {
    root: { type: 'string' }, dataset: { type: 'string' }, backends: { type: 'string' }, baseline: { type: 'string' },
    out: { type: 'string' }, 'embed-chars': { type: 'string' }, 'ollama-url': { type: 'string' }, 'cache-dir': { type: 'string' },
    'memory-vault': { type: 'string' }, iters: { type: 'string' }, exclude: { type: 'string', multiple: true },
    'per-question': { type: 'boolean' }, help: { type: 'boolean' },
  },
});

if (a.help || !a.dataset || !a.backends) {
  console.log(USAGE);
  process.exit(a.help ? 0 : 2);
}

const root = path.resolve(a.root || process.env.MG_VAULT_ROOT || process.cwd());
const log = (s) => console.error(s);
const iters = Number(a.iters || 2000);

log(`root: ${root}`);
const exclude = excludeFromRoot(root, [a.dataset, a.out, ...(a.exclude || [])]);
const docs = loadCorpus(root, { embedChars: Number(a['embed-chars'] || 1200), exclude });
const paths = docs.map((d) => d.path);
log(`corpus: ${docs.length} files`);

const all = loadDataset(path.resolve(a.dataset));
const questions = all.filter((q) => isAnswerable(q, paths));
const dropped = all.length - questions.length;
if (dropped) log(`dropped ${dropped} of ${all.length} questions: no relevant document is in the corpus`);
if (questions.length === 0) {
  console.error('no answerable questions; check --root and the dataset paths');
  process.exit(1);
}

const specs = a.backends.split(',').map((s) => s.trim()).filter(Boolean);
const backends = await createBackends(specs, {
  docs, questions, ollamaUrl: a['ollama-url'], cacheDir: a['cache-dir'] || DEFAULT_CACHE_DIR,
  log,
  memoryVault: a['memory-vault'] ? path.resolve(a['memory-vault']) : undefined,
});

const results = {};
for (const [name, search] of backends) {
  const rows = [];
  let failures = 0;
  for (const q of questions) {
    let ranked = [];
    try {
      ranked = await search(q);
    } catch (e) {
      failures++;
      if (failures === 1) log(`[${name}] search failed for ${q.id}: ${e.message}`);
    }
    const g = (p) => gradeOf(q, p);
    const rank = firstRelevantRank(ranked, g);
    rows.push({ id: q.id, rank, rr: reciprocalRank(rank), h1: hitAt(rank, 1), h5: hitAt(rank, 5), h10: hitAt(rank, 10), ndcg: ndcgAt(ranked, g, allGrades(q, paths), 10) });
  }
  if (failures) log(`[${name}] WARNING: ${failures}/${questions.length} searches failed and count as misses`);
  results[name] = { rows, failures };
}

const col = (name, key) => results[name].rows.map((r) => r[key]);
const fmt = (m) => `${m.mean.toFixed(3)} [${m.lo.toFixed(3)}, ${m.hi.toFixed(3)}]`;
const n = questions.length;
const summary = {};
console.log(`\nn = ${n} questions, ${docs.length} files, 95% bootstrap intervals (${iters} resamples)\n`);
console.log('| backend | hit@1 | hit@5 | hit@10 | MRR | nDCG@10 |');
console.log('|---|---|---|---|---|---|');
for (const name of results ? Object.keys(results) : []) {
  const m = {
    h1: bootstrapCI(col(name, 'h1'), { iters }), h5: bootstrapCI(col(name, 'h5'), { iters }), h10: bootstrapCI(col(name, 'h10'), { iters }),
    mrr: bootstrapCI(col(name, 'rr'), { iters }), ndcg: bootstrapCI(col(name, 'ndcg'), { iters }),
  };
  summary[name] = m;
  console.log(`| ${name} | ${fmt(m.h1)} | ${fmt(m.h5)} | ${fmt(m.h10)} | ${fmt(m.mrr)} | ${fmt(m.ndcg)} |`);
}

const baseline = a.baseline || (results.bm25 ? 'bm25' : Object.keys(results)[0]);
if (!results[baseline]) {
  console.error(`baseline ${baseline} is not among the backends`);
  process.exit(2);
}
console.log(`\nPaired MRR difference against ${baseline} (an interval that excludes 0 is a real difference):\n`);
console.log('| backend | MRR difference [95% CI] |');
console.log('|---|---|');
const paired = {};
for (const name of Object.keys(results)) {
  if (name === baseline) continue;
  paired[name] = pairedDiffCI(col(name, 'rr'), col(baseline, 'rr'), { iters });
  console.log(`| ${name} | ${fmt(paired[name])} |`);
}

if (a['per-question']) {
  console.log('\nRank of the first relevant document per question (- = not found):\n');
  console.log(`| id | ${Object.keys(results).join(' | ')} |`);
  console.log(`|---|${Object.keys(results).map(() => '---').join('|')}|`);
  questions.forEach((q, i) => console.log(`| ${q.id} | ${Object.keys(results).map((nm) => results[nm].rows[i].rank ?? '-').join(' | ')} |`));
}

if (a.out) {
  fs.mkdirSync(path.dirname(path.resolve(a.out)), { recursive: true });
  fs.writeFileSync(path.resolve(a.out), JSON.stringify({
    generatedAt: new Date().toISOString(), corpusFiles: docs.length, questions: n, dropped, baseline, summary, paired,
    ranks: Object.fromEntries(Object.entries(results).map(([k, v]) => [k, Object.fromEntries(v.rows.map((r) => [r.id, r.rank]))])),
  }, null, 2));
  log(`wrote ${a.out}`);
}
