// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 8, threshold T12b, owner's board engine-app-6, option A). living-docs-exempt — see the plan.
//
// `mg memory consolidate`: groups of notes that say nearly the same thing, so a person (or their agent) can merge them. From the files alone: TF-IDF and cosine
// similarity; no model, no key, no network, nothing written. The old consolidation of the private repository read a log only that repository has (episodes.jsonl) and
// called a model CLI; neither exists for an engine user (measured in plans/ms-261204-engine-app/reports/phase8-evidence.md).
import { loadRules, readNotes, walk } from './hygiene.mjs';

const MIN_TOKENS = 20;
const MIN_GROUP = 2;
const MIN_NOTES = 10;

const tokens = (text) => (text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);

const titleOf = (body, rel) => (/^#\s+(.+)$/m.exec(body)?.[1] ?? rel.split('/').pop().replace(/\.md$/i, '')).trim();

/** Groups of notes whose TF-IDF vectors have cosine similarity of at least `similarity`, as connected groups. A note with fewer than 20 words is left out: too little to compare. */
export function consolidate(root, { similarity } = {}) {
  const rules = loadRules(root);
  const threshold = similarity ?? rules.similarity;
  const files = walk(root, rules.ignore);
  const { bodies, unread } = readNotes(files);
  const docs = [];
  let skippedShort = 0;
  for (const f of files) {
    if (bodies[f.rel] === undefined) continue;
    const words = tokens(bodies[f.rel]);
    if (words.length < MIN_TOKENS) { skippedShort++; continue; }
    const tf = {};
    for (const w of words) tf[w] = (tf[w] ?? 0) + 1;
    docs.push({ rel: f.rel, title: titleOf(bodies[f.rel], f.rel), tf });
  }
  const n = docs.length;
  // With only a few notes a word that two of them share is in every note, so its weight is 0 and nothing would ever group: say that, instead of an empty answer that looks like a result.
  if (n < MIN_NOTES) return { scanned: files.length, compared: n, skipped_short: skippedShort, unread, similarity: threshold, enough: false, min_notes: MIN_NOTES, count: 0, clusters: [] };
  const df = {};
  for (const d of docs) for (const w of Object.keys(d.tf)) df[w] = (df[w] ?? 0) + 1;
  // A word that is in many notes says little about which notes belong together, and its postings list would make the pairing quadratic: measured on 7424 real notes
  // a word kept up to 0.5 x notes made one run take 59 s. Up to 100 notes: half of them; above that: 5% of the notes, at least 50.
  const commonAbove = n <= 100 ? n * 0.5 : Math.max(50, n * 0.05);
  const idf = (w) => Math.log(n / df[w]);
  for (const d of docs) {
    let norm = 0;
    d.vec = {};
    for (const [w, c] of Object.entries(d.tf)) {
      if (df[w] > commonAbove) continue;
      const weight = (1 + Math.log(c)) * idf(w);
      if (weight > 0) { d.vec[w] = weight; norm += weight * weight; }
    }
    d.norm = Math.sqrt(norm);
  }
  const postings = {};
  docs.forEach((d, i) => { for (const w of Object.keys(d.vec)) (postings[w] ??= []).push(i); });
  const edges = [];
  const dot = new Float64Array(n);
  docs.forEach((a, i) => {
    if (a.norm === 0) return;
    const touched = [];
    for (const [w, wa] of Object.entries(a.vec)) {
      for (const j of postings[w]) {
        if (j <= i) continue;
        if (dot[j] === 0) touched.push(j);
        dot[j] += wa * docs[j].vec[w];
      }
    }
    for (const j of touched) {
      const sim = dot[j] / (a.norm * docs[j].norm);
      dot[j] = 0;
      if (sim >= threshold) edges.push({ i, j, sim });
    }
  });
  // Connected groups. A note that is a little like two different groups chains them into one (measured on 7424 real notes: one group of 2252 at 0.35), and a chain of
  // notes that each overlap the next cannot be cut by a higher bar at all (tested). A group of more than MAX_GROUP notes is therefore cut around seed notes: the note with
  // the most close neighbours and its closest unclaimed neighbours (at most MAX_GROUP in all), then the next seed, until none is left.
  const MAX_GROUP = 50;
  const components = (members, usable) => {
    const parent = new Map(members.map((m) => [m, m]));
    const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    for (const e of usable) if (parent.has(e.i) && parent.has(e.j)) parent.set(find(e.i), find(e.j));
    const by = new Map();
    for (const m of members) { const r = find(m); (by.get(r) ?? by.set(r, []).get(r)).push(m); }
    return [...by.values()].filter((g) => g.length >= MIN_GROUP);
  };
  const aroundSeeds = (members) => {
    const inside = new Set(members);
    const near = new Map(members.map((m) => [m, []]));
    for (const e of edges) if (inside.has(e.i) && inside.has(e.j)) { near.get(e.i).push([e.j, e.sim]); near.get(e.j).push([e.i, e.sim]); }
    const taken = new Set();
    const out = [];
    for (const seed of [...members].sort((a, b) => near.get(b).length - near.get(a).length || a - b)) {
      if (taken.has(seed)) continue;
      const mates = near.get(seed).filter(([m]) => !taken.has(m)).sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, MAX_GROUP - 1).map(([m]) => m);
      if (mates.length === 0) continue;
      for (const m of [seed, ...mates]) taken.add(m);
      out.push([seed, ...mates]);
    }
    return out;
  };
  let splitGroups = 0;
  const groups = components(docs.map((_, i) => i), edges).flatMap((g) => {
    if (g.length <= MAX_GROUP) return [g];
    splitGroups++;
    return aroundSeeds(g);
  });
  const inGroup = (g) => { const s = new Set(g); return edges.filter((e) => s.has(e.i) && s.has(e.j)).map((e) => e.sim); };
  const clusters = groups
    .map((g) => {
      const inside = inGroup(g);
      const shared = Object.keys(docs[g[0]].vec).filter((w) => g.every((k) => docs[k].vec[w])).sort((x, y) => idf(y) - idf(x) || x.localeCompare(y)).slice(0, 5);
      return {
        notes: g.map((k) => ({ path: docs[k].rel, title: docs[k].title })).sort((x, y) => x.path.localeCompare(y.path)),
        similarity: { min: Number(Math.min(...inside).toFixed(3)), max: Number(Math.max(...inside).toFixed(3)) },
        shared_terms: shared,
      };
    })
    .sort((a, b) => b.notes.length - a.notes.length || a.notes[0].path.localeCompare(b.notes[0].path));
  return { scanned: files.length, compared: n, skipped_short: skippedShort, unread, similarity: threshold, enough: true, min_notes: MIN_NOTES, split_groups: splitGroups, count: clusters.length, clusters };
}

/** The groups as a person reads them. */
export function consolidateLines(r) {
  if (!r.enough) return [`compared ${r.compared} note(s): TF-IDF needs at least ${r.min_notes} notes with ${MIN_TOKENS} words or more to tell which ones belong together, so no groups are looked for yet`];
  if (!r.count) return [`compared ${r.compared} note(s) at similarity ${r.similarity}: no group of near-duplicate notes`];
  const out = [`compared ${r.compared} note(s) at similarity ${r.similarity}: ${r.count} group(s) that say nearly the same thing`];
  r.clusters.forEach((c, i) => {
    out.push('', `group ${i + 1}  (${c.notes.length} notes, similarity ${c.similarity.min} to ${c.similarity.max}${c.shared_terms.length ? `, shared: ${c.shared_terms.join(' ')}` : ''})`);
    for (const note of c.notes) out.push(`  ${note.path}  ${note.title}`);
  });
  return out;
}
