#!/usr/bin/env node
// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 5, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Performance budget of the tier-0 backend, measured instead of assumed:
//   node scripts/memory-core/bench.mjs --vault <markdown dir> [--model bge-m3] [--queries questions.jsonl] [--json]
// Budgets (plan 261115): keyword index <= 60 s per 10k files, warm p95 <= 300 ms, cold start <= 3 s,
// resident memory after queries <= 300 MB, index <= 3x the markdown size. A semantic run (--model) also reports
// vector build time, but the warm latency then includes one embedding call to the local Ollama server.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { isMainModule } from './is-main.mjs';

export const BUDGET = { indexSecondsPer10k: 60, warmP95Ms: 300, coldStartMs: 3000, rssMb: 300, indexToMarkdown: 3 };

export function percentile(values, p) {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}

/** Compares measurements with the budget; each line says what was measured, the limit, and whether it passes. */
export function verdict(m) {
  const lines = [
    ['keyword index, seconds per 10k files', m.indexSecondsPer10k, BUDGET.indexSecondsPer10k],
    ['warm query p95, ms', m.warmP95Ms, BUDGET.warmP95Ms],
    ['cold start to first result, ms', m.coldStartMs, BUDGET.coldStartMs],
    ['resident memory after queries, MB', m.rssMb, BUDGET.rssMb],
    ['index size / markdown size', m.indexToMarkdown, BUDGET.indexToMarkdown],
  ];
  return lines.map(([name, value, limit]) => ({ name, value: Number(value.toFixed(2)), limit, pass: value <= limit }));
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TIER0 = pathToFileURL(path.join(HERE, 'tier0', 'with-ollama.mjs')).href;
const TIER0_KEYWORD = pathToFileURL(path.join(HERE, 'tier0', 'index.mjs')).href;

function dirBytes(dir, ext) {
  let n = 0;
  const stack = [dir];
  while (stack.length) {
    for (const e of fs.readdirSync(stack.pop(), { withFileTypes: true, recursive: false })) {
      const p = path.join(e.parentPath ?? e.path, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (!ext || p.endsWith(ext)) n += fs.statSync(p).size;
    }
  }
  return n;
}

if (isMainModule(import.meta.url, process.argv[1])) {
  const { values: a } = parseArgs({ options: { vault: { type: 'string' }, model: { type: 'string' }, queries: { type: 'string' }, json: { type: 'boolean' }, child: { type: 'string' }, data: { type: 'string' }, help: { type: 'boolean' } } });

  if (a.child) {
    // Cold-start probe: a fresh process opens an existing index and answers one query.
    const t0 = performance.now();
    const mod = await import(a.model ? TIER0 : TIER0_KEYWORD);
    const b = mod.createBackend({ vaultRoot: a.vault, dataDir: a.data, ...(a.model ? { model: a.model, autoEmbed: false } : {}) });
    await b.search('hướng dẫn cài đặt hệ thống');
    process.stdout.write(JSON.stringify({ ms: performance.now() - t0 }));
    await b.close();
    process.exit(0);
  }

  if (a.help || !a.vault) {
    console.log('usage: node scripts/memory-core/bench.mjs --vault <markdown dir> [--model <ollama model>] [--queries questions.jsonl] [--json]');
    process.exit(a.help ? 0 : 2);
  }
  const vault = path.resolve(a.vault);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-bench-'));
  const mod = await import(a.model ? TIER0 : TIER0_KEYWORD);
  const backend = mod.createBackend({ vaultRoot: vault, dataDir: data, ...(a.model ? { model: a.model, autoEmbed: false } : {}) });

  const r = backend.reindex({ full: true });
  const files = r.indexed;
  const indexSeconds = r.duration_ms / 1000;
  let vectorSeconds = null;
  if (a.model) {
    const t = performance.now();
    await backend.embedPending({});
    vectorSeconds = (performance.now() - t) / 1000;
  }

  const queries = a.queries
    ? fs.readFileSync(path.resolve(a.queries), 'utf8').trim().split('\n').map((l) => JSON.parse(l).text).slice(0, 200)
    : ['hướng dẫn cài đặt', 'how to deploy the service', 'tại sao không dùng', 'policy gate approval', 'database migration', 'plan build verify'];
  await backend.search(queries[0]); // first call opens statements and loads vectors; not part of the warm measurement
  const times = [];
  for (let i = 0; i < Math.max(60, queries.length); i++) {
    const t = performance.now();
    await backend.search(queries[i % queries.length]);
    times.push(performance.now() - t);
  }
  const rssMb = process.memoryUsage().rss / 1048576;
  await backend.close();

  const cold = [];
  for (let i = 0; i < 3; i++) cold.push(JSON.parse(execFileSync(process.execPath, ['--no-warnings', fileURLToPath(import.meta.url), '--child', 'x', '--vault', vault, '--data', data, ...(a.model ? ['--model', a.model] : [])], { encoding: 'utf8' })).ms);

  const mdBytes = dirBytes(vault, '.md');
  const indexBytes = fs.statSync(path.join(data, 'index.sqlite')).size;
  const m = {
    files,
    indexSecondsPer10k: (indexSeconds / files) * 10_000,
    warmP95Ms: percentile(times, 95),
    warmP50Ms: percentile(times, 50),
    coldStartMs: Math.max(...cold),
    rssMb,
    indexToMarkdown: indexBytes / mdBytes,
    vectorSeconds,
    markdownMb: mdBytes / 1048576,
    indexMb: indexBytes / 1048576,
  };
  const v = verdict(m);
  if (a.json) console.log(JSON.stringify({ measurements: m, verdict: v }, null, 2));
  else {
    console.log(`${files} files, ${m.markdownMb.toFixed(1)} MB markdown, index ${m.indexMb.toFixed(1)} MB${a.model ? `, model ${a.model}` : ' (keyword only)'}`);
    console.log(`warm p50 ${m.warmP50Ms.toFixed(1)} ms${vectorSeconds === null ? '' : `, vectors built in ${vectorSeconds.toFixed(0)} s`}\n`);
    console.log('| budget line | measured | limit | |');
    console.log('|---|---|---|---|');
    for (const x of v) console.log(`| ${x.name} | ${x.value} | ${x.limit} | ${x.pass ? 'pass' : 'FAIL'} |`);
  }
  fs.rmSync(data, { recursive: true, force: true });
  process.exit(v.every((x) => x.pass) ? 0 : 1);
}
