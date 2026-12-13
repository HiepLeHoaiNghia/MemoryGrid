// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3). living-docs-exempt — benchmark tooling, documented in scripts/memory-eval/benchmark/README.md.
// Mechanical checks of a drafted question file, so that no question reaches the judges with an evidence quote that is not in the page,
// or with a "paraphrase" that reuses the words of the original (which would make the paraphrase set measure nothing).
//
//   node check-questions.mjs --corpus <dir> <questions.jsonl>
//
// One JSON object per line: { id, path, q, q_para, quote } for an answerable question (path relative to the corpus dir, quote = a sentence
// of that page that answers it, copied exactly), or { id, q, q_para, unanswerable: true } for a question the corpus does not answer.
import fs from 'node:fs';
import path from 'node:path';

const STOP = new Set('the a an and or of to in on for with is are was were be been how what which when where why does do did can could should would will it its this that these those from by as at into about than then there their they them you your i we our'.split(' '));
const words = (s) => (s.toLowerCase().match(/[a-z0-9][a-z0-9_.-]*/g) ?? []).map((w) => w.replace(/[.-]+$/, '')).filter((w) => w.length >= 4 && !STOP.has(w));
const norm = (s) => s.replace(/\s+/g, ' ').trim();
const stem = (w) => w.replace(/(ing|ed|es|s)$/, '');

export function overlap(a, b) {
  const A = new Set(words(a).map(stem));
  const B = new Set(words(b).map(stem));
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / new Set([...A, ...B]).size;
}

export function checkRow(row, corpus, pageCache = new Map()) {
  const errs = [];
  for (const k of ['id', 'q', 'q_para']) if (typeof row[k] !== 'string' || !row[k].trim()) errs.push(`${k} missing`);
  if (errs.length) return errs;
  if (!/\?\s*$/.test(row.q) || !/\?\s*$/.test(row.q_para)) errs.push('a question ends with ?');
  if (row.q.length > 220 || row.q_para.length > 220) errs.push('question longer than 220 characters');
  if (norm(row.q).toLowerCase() === norm(row.q_para).toLowerCase()) errs.push('paraphrase equals the question');
  const o = overlap(row.q, row.q_para);
  if (o > 0.34) errs.push(`paraphrase shares too many words with the question (${o.toFixed(2)} > 0.34); reword it`);
  if (row.unanswerable) return errs;
  if (typeof row.path !== 'string' || typeof row.quote !== 'string') return [...errs, 'path and quote are required'];
  const file = path.join(corpus, row.path);
  if (!file.startsWith(corpus + path.sep)) return [...errs, 'path leaves the corpus'];
  if (!pageCache.has(file)) pageCache.set(file, fs.existsSync(file) ? norm(fs.readFileSync(file, 'utf8')) : null);
  const page = pageCache.get(file);
  if (page === null) return [...errs, `no such page: ${row.path}`];
  const quote = norm(row.quote);
  if (quote.length < 30) errs.push('quote shorter than 30 characters');
  if (!page.includes(quote)) errs.push('quote is not a verbatim part of the page');
  return errs;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const ci = args.indexOf('--corpus');
  const corpus = path.resolve(args[ci + 1] ?? '');
  const file = args.filter((a, i) => i !== ci && i !== ci + 1)[0];
  const rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l, i) => { try { return JSON.parse(l); } catch { return { id: `line${i + 1}`, bad: true }; } });
  const cache = new Map();
  const ids = new Set();
  let bad = 0;
  for (const r of rows) {
    const errs = r.bad ? ['not JSON'] : checkRow(r, corpus, cache);
    if (ids.has(r.id)) errs.push('duplicate id');
    ids.add(r.id);
    if (errs.length) { bad++; console.log(`${r.id}: ${errs.join('; ')}`); }
  }
  console.log(`${rows.length} rows, ${bad} with problems`);
  process.exit(bad ? 1 : 0);
}
