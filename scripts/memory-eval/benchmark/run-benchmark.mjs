// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3). living-docs-exempt — benchmark tooling, see README.md next to it.
//
//   node run-benchmark.mjs --corpus <dir of notes> --questions data/questions.jsonl [--systems a,b,c] [--out results.json] [--md table.md]
//
// For every system: start it over MCP stdio, let it index the folder, ask every question as a person would, and score what came back.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SYSTEMS } from './lib/systems.mjs';
import { scoreAnswerable, scoreUnanswerable, withCi, pct } from './lib/score.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const source = path.resolve(opt('corpus', ''));
const questionsFile = opt('questions', '');
if (!fs.existsSync(source) || !questionsFile) { console.error('usage: node run-benchmark.mjs --corpus <dir> --questions <file.jsonl> [--systems a,b] [--out results.json] [--md table.md]'); process.exit(2); }
// Every system sees the same files, copied to a folder outside any git repository: the baseline lists files with `git ls-files`, which returns nothing for a folder whose files are not committed (the first run on the synthetic notes scored the baseline 0% for that reason).
const corpus = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-corpus-'));
fs.cpSync(source, corpus, { recursive: true });
process.on('exit', () => fs.rmSync(corpus, { recursive: true, force: true }));
const names = (opt('systems', Object.keys(SYSTEMS).join(','))).split(',');
for (const n of names) if (!SYSTEMS[n]) { console.error(`unknown system ${n}; known: ${Object.keys(SYSTEMS).join(', ')}`); process.exit(2); }
const log = (s) => console.error(s);

const rows = fs.readFileSync(questionsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const answerable = rows.filter((r) => !r.unanswerable);
const unanswerable = rows.filter((r) => r.unanswerable);
const sets = {
  direct: answerable.map((r) => ({ id: r.id, path: r.path, text: r.q })),
  paraphrase: answerable.map((r) => ({ id: r.id, path: r.path, text: r.q_para })),
};
const nos = unanswerable.map((r) => ({ id: r.id, text: r.q }));
log(`${answerable.length} answerable questions (each asked twice: direct and paraphrased), ${nos.length} unanswerable`);

const results = {};
for (const name of names) {
  log(`== ${name}`);
  const sys = SYSTEMS[name];
  let live;
  try { live = await sys.start({ corpus, log }); } catch (e) { log(`  could not start: ${e.message}`); results[name] = { error: e.message }; continue; }
  const out = { kind: sys.kind, indexSeconds: live.indexSeconds, serverInfo: live.init?.serverInfo ?? null, tools: live.tools ? { count: live.tools.length, chars: JSON.stringify(live.tools).length } : null, errors: [] };
  // `--query-style keywords` asks with the content words only (no question words), the way full-text search is usually fed; the default asks the question as written.
  const STOP = new Set('the a an and or of to in on for with is are was were be been how what which when where why does do did can could should would will it its this that these those from by as at into about than then there their they them you your i we our if so not no'.split(' '));
  const styled = opt('query-style', 'plain') === 'keywords' ? (t) => (t.toLowerCase().match(/[\p{L}\p{N}_.-]+/gu) ?? []).filter((w) => !STOP.has(w)).join(' ') : (t) => t;
  const ask = async (q) => {
    const t0 = performance.now();
    try { const r = await live.search(styled(q.text)); out.latencies.push(performance.now() - t0); return r; } catch (e) { out.errors.push(`${q.id}: ${e.message}`); return []; }
  };
  out.latencies = [];
  out.topCoverage = { direct: [], paraphrase: [], unanswerable: [] }; // only systems that report coverage fill this
  out.rankings = { direct: {}, paraphrase: {}, unanswerable: {} }; // what each system returned for each question, best first, so a check can be repeated without asking the systems again
  out.coverages = { direct: {}, paraphrase: {}, unanswerable: {} };
  try {
    for (const [setName, qs] of Object.entries(sets)) {
      const ranked = new Map();
      for (const q of qs) { const r = await ask(q); ranked.set(q.id, r); if (r.coverage) out.topCoverage[setName].push({ id: q.id, top: r.coverage[0] ?? null }); }
      out[setName] = scoreAnswerable(qs, ranked);
      for (const [id, r] of ranked) { out.rankings[setName][id] = [...r]; if (r.coverage) out.coverages[setName][id] = r.coverage; }
      log(`  ${setName}: hit@1 ${pct(out[setName].hit1.mean)} hit@5 ${pct(out[setName].hit5.mean)} MRR ${out[setName].mrr.mean.toFixed(3)}`);
    }
    const ranked = new Map();
    for (const q of nos) { const r = await ask(q); ranked.set(q.id, r); if (r.coverage) out.topCoverage.unanswerable.push({ id: q.id, top: r.coverage[0] ?? null }); }
    out.unanswerable = scoreUnanswerable(nos, ranked);
    for (const [id, r] of ranked) { out.rankings.unanswerable[id] = [...r]; if (r.coverage) out.coverages.unanswerable[id] = r.coverage; }
    log(`  unanswerable that still return something: ${pct(out.unanswerable.returnsSomething.mean)}`);
  } finally {
    await live.close();
  }
  const lat = out.latencies.sort((a, b) => a - b);
  out.medianLatencyMs = lat[lat.length >> 1] ?? null;
  delete out.latencies;
  results[name] = out;
}

const meta = { corpus: path.basename(corpus), answerable: answerable.length, unanswerable: nos.length, node: process.version, at: new Date().toISOString() };
if (opt('out')) fs.writeFileSync(opt('out'), `${JSON.stringify({ meta, results }, null, 1)}\n`);

const f3 = (c) => c.toFixed(3);
const lines = [
  `| System | hit@1 direct | hit@5 direct | MRR direct | hit@1 paraphrase | hit@5 paraphrase | MRR paraphrase | unanswerable that still return something | tools/list (chars) | index (s) | median query (ms) |`,
  `|---|---|---|---|---|---|---|---|---|---|---|`,
];
for (const [name, r] of Object.entries(results)) {
  if (r.error) { lines.push(`| ${name} | did not run: ${r.error.replace(/\|/g, '/').slice(0, 120)} | | | | | | | | | |`); continue; }
  lines.push(`| ${name} | ${withCi(r.direct.hit1)} | ${withCi(r.direct.hit5)} | ${withCi(r.direct.mrr, f3)} | ${withCi(r.paraphrase.hit1)} | ${withCi(r.paraphrase.hit5)} | ${withCi(r.paraphrase.mrr, f3)} | ${withCi(r.unanswerable.returnsSomething)} | ${r.tools?.chars ?? 'n/a'} | ${r.indexSeconds?.toFixed(1)} | ${r.medianLatencyMs?.toFixed(0)} |`);
}
const table = lines.join('\n');
if (opt('md')) fs.writeFileSync(opt('md'), `${table}\n`);
console.log(`\n${table}`);
for (const [name, r] of Object.entries(results)) if (r.errors?.length) console.log(`\n${name}: ${r.errors.length} question(s) failed, first: ${r.errors[0]}`);
