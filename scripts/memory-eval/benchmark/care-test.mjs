// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3, planted-defects test). living-docs-exempt — benchmark tooling, see README.md next to it.
//
//   node care-test.mjs [--out care.json]
//
// 1. Vault care on a vault of 275 synthetic notes with planted defects (data/synthetic-planted.json): 20 pairs of notes that say the same thing in different words,
//    10 pairs that contradict each other (5 by a number, 5 by a name), 15 notes that a newer note replaces (all of them old), and 15 old notes that are still true.
//    The checks are the ones `mg memory consolidate`, `mg memory conflicts` and `mg memory review` run, with their default settings.
// 2. Dated facts: 10 scenarios in which a fact changes, asked with `as_of` through the memory server over MCP stdio.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { consolidate } from '../../memory-core/consolidate.mjs';
import { conflicts } from '../../memory-core/conflicts.mjs';
import { review } from '../../memory-core/review.mjs';
import { mulberry32 } from '../lib/metrics.mjs';
import { McpStdio } from './lib/mcp-stdio.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(HERE, 'data');
const REPO = path.resolve(HERE, '../../..');
const DAY = 86_400_000;
const pct = (x) => `${(x * 100).toFixed(0)}%`;

/** Copy the notes into a fresh folder and give each a modification date: the 30 old ones 400 to 700 days ago, the rest 1 to 120 days ago (seeded, so a run can be repeated). */
export function buildVault(manifest, now = Date.now()) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'care-vault-'));
  fs.cpSync(path.join(DATA, 'synthetic-notes'), root, { recursive: true });
  const old = new Set([...manifest.stale.map((s) => s.old), ...manifest.oldButTrue]);
  const rand = mulberry32(5);
  for (const f of fs.readdirSync(root)) {
    const days = old.has(f) ? 400 + Math.floor(rand() * 300) : 1 + Math.floor(rand() * 120);
    const t = new Date(now - days * DAY);
    fs.utimesSync(path.join(root, f), t, t);
  }
  return root;
}

const pairKey = (a, b) => [a, b].sort().join('|');

export function vaultCare(manifest, root) {
  const dup = new Set(manifest.duplicates.map(([a, b]) => pairKey(a, b)));
  const con = manifest.contradictions.map((c) => ({ key: pairKey(...c.notes), kind: c.kind }));
  const planted = new Set([...dup, ...con.map((c) => c.key)]);

  // consolidate: a planted pair is found when both notes sit in one group. A group is right when it holds at least one planted pair (a contradiction is two notes about one subject, so it belongs in a group too).
  const cons = consolidate(root);
  const groups = cons.clusters.map((c) => c.notes.map((n) => n.path));
  const together = (a, b) => groups.some((g) => g.includes(a) && g.includes(b));
  const dupFound = manifest.duplicates.filter(([a, b]) => together(a, b)).length;
  const rightGroups = groups.filter((g) => g.some((a) => g.some((b) => a < b && planted.has(pairKey(a, b))))).length;
  const notesInGroups = new Set(groups.flat());
  const plantedNotes = new Set([...manifest.duplicates.flat(), ...manifest.contradictions.flatMap((c) => c.notes)]);

  // conflicts: a planted contradiction is found when the pair of notes is reported.
  const k = conflicts(root, { top: 1000 });
  const pairs = k.notes.pairs.map((p) => pairKey(p.a, p.b));
  const conFound = (kind) => con.filter((c) => (kind ? c.kind === kind : true) && pairs.includes(c.key)).length;
  const conRight = pairs.filter((p) => con.some((c) => c.key === p)).length;

  // review: old notes first. The tool lists notes that have not been touched for N days; it does not say whether they are still true.
  const rv = review(root, { days: 180, top: 1000 });
  const listed = new Set(rv.notes.map((n) => n.path));
  const stale = manifest.stale.map((s) => s.old);
  const staleFound = stale.filter((f) => listed.has(f)).length;
  const oldTrueListed = manifest.oldButTrue.filter((f) => listed.has(f)).length;

  return {
    consolidate: { groups: groups.length, duplicatePairsPlanted: manifest.duplicates.length, duplicatePairsFound: dupFound, groupsHoldingAPlantedPair: rightGroups, falseAlarmGroups: groups.length - rightGroups, notesInGroups: notesInGroups.size, notesInGroupsThatAreNotPlanted: [...notesInGroups].filter((n) => !plantedNotes.has(n)).length },
    conflicts: { pairsReported: pairs.length, plantedPairs: con.length, found: conFound(), foundByNumber: conFound('num'), plantedByNumber: con.filter((c) => c.kind === 'num').length, foundByName: conFound('text'), plantedByName: con.filter((c) => c.kind === 'text').length, falseAlarmPairs: pairs.length - conRight },
    review: { oldNotesListed: listed.size, stalePlanted: stale.length, staleListed: staleFound, oldButTrueListed: oldTrueListed, listedThatAreNotSuperseded: oldTrueListed + [...listed].filter((f) => !stale.includes(f) && !manifest.oldButTrue.includes(f)).length },
  };
}

const iso = (d) => new Date(d).toISOString().slice(0, 10);

/**
 * The case `mg memory conflicts` says it handles: two notes that say nearly the same thing and differ in a number. For each planted contradiction by number, a copy of the first
 * note with its number swapped for the other note's number is added to a copy of the vault; the pair counts as found when the tool reports it.
 */
export function documentedCase(manifest, root) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'care-ideal-'));
  fs.cpSync(root, copy, { recursive: true });
  const trials = manifest.contradictions.filter((c) => c.kind === 'num').map((c, i) => {
    const [a, b] = c.notes;
    const from = manifest.facts[a].value, to = manifest.facts[b].value;
    const swapped = fs.readFileSync(path.join(root, a), 'utf8').replace(new RegExp(`\\b${from}\\b`, 'g'), to);
    const name = `ideal-${i + 1}.md`;
    fs.writeFileSync(path.join(copy, name), swapped);
    return { a, name };
  });
  const pairs = new Set(conflicts(copy, { top: 1000 }).notes.pairs.map((p) => pairKey(p.a, p.b)));
  fs.rmSync(copy, { recursive: true, force: true });
  return { trials: trials.length, found: trials.filter((t) => pairs.has(pairKey(t.a, t.name))).length };
}

/** Ten timelines: [value, valid_from]… in order. Probes sit in the middle of every interval and at the end; the right answer is the value of that interval. */
const SCENARIOS = [
  ['database', [['MySQL', '2026-01-10'], ['PostgreSQL', '2026-06-01']]],
  ['owner', [['Lan', '2026-02-01'], ['Minh', '2026-05-15']]],
  ['region', [['eu-west-1', '2026-01-05'], ['us-east-2', '2026-04-20']]],
  ['language', [['Python', '2026-03-01'], ['Go', '2026-08-01']]],
  ['queue', [['RabbitMQ', '2026-02-10'], ['Kafka', '2026-07-01']]],
  ['database', [['MongoDB', '2026-01-02'], ['PostgreSQL', '2026-03-15']]],
  ['owner', [['An', '2026-01-20'], ['Binh', '2026-04-01'], ['An', '2026-09-01']]], // changes back
  ['region', [['us-west-2', '2026-02-02'], ['eu-central-1', '2026-05-05'], ['us-west-2', '2026-10-10']]], // changes back
  ['queue', [['SQS', '2026-01-15'], ['NATS', '2026-03-20'], ['Kafka', '2026-06-25']]], // three changes in a row
  ['language', [['Java', '2026-02-12'], ['Kotlin', '2026-05-30'], ['Rust', '2026-09-15']]],
];

export async function datedFacts() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'care-home-'));
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'care-kg-'));
  const c = new McpStdio('node', ['--no-warnings', path.join(REPO, 'scripts/memory-core/serve.mjs')], { env: { PATH: process.env.PATH, HOME: home, MG_MEMORY_VAULT: vault, MG_MEMORY_EMBED_MODEL: '' } });
  await c.initialize();
  const results = [];
  try {
    for (const [i, [pred, line]] of SCENARIOS.entries()) {
      const subject = `service-${i + 1}`;
      for (const [value, from] of line) {
        const r = await c.call('memory_kg_add', { subject, predicate: pred, object: value, valid_from: from });
        if (r.isError) throw new Error(`kg_add refused: ${r.text.slice(0, 200)}`);
      }
      const probes = [];
      for (let j = 0; j < line.length; j++) {
        const start = Date.parse(line[j][1]);
        const end = j + 1 < line.length ? Date.parse(line[j + 1][1]) : start + 60 * DAY;
        probes.push({ at: iso(start + (end - start) / 2), want: line[j][0] });
      }
      let right = 0;
      const notes = [];
      for (const p of probes) {
        const r = await c.call('memory_kg_query', { entity: subject, as_of: p.at });
        const facts = JSON.parse(r.text.split('\n')[0]).facts ?? []; // the first line is the answer; a second block warns that note text is data
        const mine = facts.filter((f) => f.predicate === pred && f.subject === subject);
        const values = [...new Set(mine.map((f) => f.object))]; // with as_of the tool returns the facts valid on that day; `current` means valid today, so it is not used here
        if (values.length === 1 && values[0] === p.want) right++; else notes.push(`as_of ${p.at}: wanted ${p.want}, got ${JSON.stringify(values)}`);
      }
      // no as_of: the last value must be the one marked current
      const now = await c.call('memory_kg_query', { entity: subject });
      const nowFacts = (JSON.parse(now.text.split('\n')[0]).facts ?? []).filter((f) => f.predicate === pred);
      const currentValues = [...new Set(nowFacts.filter((f) => f.current).map((f) => f.object))];
      const last = line[line.length - 1][0];
      const currentOk = currentValues.length === 1 && currentValues[0] === last;
      if (!currentOk) notes.push(`current: wanted ${last}, got ${JSON.stringify(currentValues)}`);
      results.push({ scenario: i + 1, changes: line.length - 1, probes: probes.length, probesRight: right, currentOk, passed: right === probes.length && currentOk, notes });
    }
  } finally {
    await c.close();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(vault, { recursive: true, force: true });
  }
  return results;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const manifest = JSON.parse(fs.readFileSync(path.join(DATA, 'synthetic-planted.json'), 'utf8'));
  const root = buildVault(manifest);
  const care = vaultCare(manifest, root);
  care.documentedCase = documentedCase(manifest, root);
  fs.rmSync(root, { recursive: true, force: true });
  const dated = await datedFacts();
  const out = { care, dated };
  const oi = process.argv.indexOf('--out');
  if (oi >= 0) fs.writeFileSync(process.argv[oi + 1], `${JSON.stringify(out, null, 1)}\n`);
  const c = care.consolidate, k = care.conflicts, r = care.review;
  console.log(`consolidate: found ${c.duplicatePairsFound} of ${c.duplicatePairsPlanted} planted duplicate pairs (${pct(c.duplicatePairsFound / c.duplicatePairsPlanted)}); ${c.groups} groups, ${c.falseAlarmGroups} hold no planted pair (${pct(c.falseAlarmGroups / c.groups)}); ${c.notesInGroupsThatAreNotPlanted} of ${c.notesInGroups} grouped notes are not planted`);
  console.log(`conflicts: found ${k.found} of ${k.plantedPairs} planted contradictions (${pct(k.found / k.plantedPairs)}); by number ${k.foundByNumber}/${k.plantedByNumber}, by name ${k.foundByName}/${k.plantedByName}; ${k.pairsReported} pairs reported, ${k.falseAlarmPairs} not planted (${pct(k.falseAlarmPairs / Math.max(1, k.pairsReported))})`);
  console.log(`review: listed ${r.staleListed} of ${r.stalePlanted} planted stale notes (${pct(r.staleListed / r.stalePlanted)}) among ${r.oldNotesListed} old notes; ${r.listedThatAreNotSuperseded} of them are not superseded (${pct(r.listedThatAreNotSuperseded / Math.max(1, r.oldNotesListed))})`);
  console.log(`conflicts, the case its description names (a near copy of a note with another number): found ${care.documentedCase.found} of ${care.documentedCase.trials}`);
  console.log(`dated facts: ${dated.filter((d) => d.passed).length} of ${dated.length} scenarios right`);
  for (const d of dated.filter((x) => !x.passed)) console.log(`  scenario ${d.scenario}: ${d.notes.join('; ')}`);
}
