// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3, closes the last box of Phase 2). living-docs-exempt — benchmark tooling.
// What would it cost to drop the results whose `coverage` (the share of the query words found) is below a limit?
// Reads the raw rankings and coverages that run-benchmark.mjs saved, so no system is asked again.
//
//   node coverage-cut.mjs <results.json> <questions.jsonl> [system]     (default system: mg-keyword)
import fs from 'node:fs';
import { scoreAnswerable, scoreUnanswerable, pct } from './lib/score.mjs';

const [resultsFile, questionsFile, system = 'mg-keyword'] = process.argv.slice(2);
if (!resultsFile || !questionsFile) { console.error('usage: node coverage-cut.mjs <results.json> <questions.jsonl> [system]'); process.exit(2); }
const { results } = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
const r = results[system];
if (!r?.coverages) { console.error(`${system} has no coverage data in ${resultsFile}`); process.exit(1); }
const rows = fs.readFileSync(questionsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const answerable = rows.filter((x) => !x.unanswerable).map((x) => ({ id: x.id, path: x.path }));
const unanswerable = rows.filter((x) => x.unanswerable).map((x) => ({ id: x.id }));

const cut = (set, limit) => new Map(Object.entries(r.rankings[set]).map(([id, paths]) => [id, paths.filter((_, i) => (r.coverages[set][id]?.[i] ?? 1) >= limit)]));
const out = [];
for (const limit of [0, 0.34, 0.5, 0.67, 0.75, 1]) {
  const d = scoreAnswerable(answerable, cut('direct', limit));
  const p = scoreAnswerable(answerable, cut('paraphrase', limit));
  const u = scoreUnanswerable(unanswerable, cut('unanswerable', limit));
  out.push({ limit, directHit5: d.hit5.mean, paraHit5: p.hit5.mean, directHit1: d.hit1.mean, paraHit1: p.hit1.mean, unanswerableReturns: u.returnsSomething.mean });
}
console.log(`| coverage limit (drop results below) | hit@1 direct | hit@5 direct | hit@1 paraphrase | hit@5 paraphrase | unanswerable that still return something |\n|---|---|---|---|---|---|`);
for (const o of out) console.log(`| ${o.limit} | ${pct(o.directHit1)} | ${pct(o.directHit5)} | ${pct(o.paraHit1)} | ${pct(o.paraHit5)} | ${pct(o.unanswerableReturns)} |`);
