// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3). living-docs-exempt — benchmark tooling.
// Splits the saved result of a run over a question file that has a `lang` field into one table per language, with the same intervals.
//
//   node by-language.mjs <results.json> <questions.jsonl>
import fs from 'node:fs';
import { bootstrapCI } from '../lib/metrics.mjs';

const [resultsFile, questionsFile] = process.argv.slice(2);
if (!resultsFile || !questionsFile) { console.error('usage: node by-language.mjs <results.json> <questions.jsonl>'); process.exit(2); }
const { results } = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
const langOf = new Map(fs.readFileSync(questionsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((q) => [q.id, q.lang]));
const f = (c, d = 1) => `${(c.mean * (d === 1 ? 100 : 1)).toFixed(d === 1 ? 1 : 3)}${d === 1 ? '%' : ''} [${(c.lo * (d === 1 ? 100 : 1)).toFixed(d === 1 ? 0 : 3)}-${(c.hi * (d === 1 ? 100 : 1)).toFixed(d === 1 ? 0 : 3)}]`;

for (const lang of [...new Set(langOf.values())]) {
  console.log(`\n### ${lang} (${[...langOf.values()].filter((l) => l === lang).length} questions, each asked as written and reworded)\n`);
  console.log('| System | hit@1 direct | hit@5 direct | MRR direct | hit@1 paraphrase | hit@5 paraphrase | MRR paraphrase |\n|---|---|---|---|---|---|---|');
  for (const [name, r] of Object.entries(results)) {
    if (r.error) { console.log(`| ${name} | did not run | | | | | |`); continue; }
    const cell = (set, key, d) => f(bootstrapCI(r[set].rows.filter((x) => langOf.get(x.id) === lang).map((x) => x[key]), { seed: 7 }), d);
    console.log(`| ${name} | ${cell('direct', 'h1')} | ${cell('direct', 'h5')} | ${cell('direct', 'rr', 3)} | ${cell('paraphrase', 'h1')} | ${cell('paraphrase', 'h5')} | ${cell('paraphrase', 'rr', 3)} |`);
  }
}
