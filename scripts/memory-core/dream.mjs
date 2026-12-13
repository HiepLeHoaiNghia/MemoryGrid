// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 14b, threshold T18, owner's board engine-app-7, option A). living-docs-exempt — see the plan.
//
// `mg memory dream`: the topics that keep coming back in a person's own notes. Read only, no model, no key, no network, nothing written. The private `dreaming-worker` mines a log
// of finished tasks (`~/.memorygrid-history/episodes.jsonl`) that only the owner's workflow writes and has an agent CLI write the lessons; an engine user has neither, so this mines the
// notes that are already in the vault (measured in plans/ms-261204-engine-app/reports/phase14b-evidence.md). It finds, it does not write: the lesson note is a later, separate step.
//
// How: a word (or two words next to each other, inside one sentence) that is in at least `min` notes but not in a large part of the vault is a candidate; candidates whose notes
// overlap are one topic; the topics are ranked by how many notes they hold times how rare their words are. A topic whose notes all carry the same title is a template (every
// "Meeting notes" shares "action items"), not a topic, and is dropped. Notes of the engine itself (learned skills, skill reports) and hidden folders are not mined.
import fs from 'node:fs';
import { loadRules, readNotes, walk } from './hygiene.mjs';
import { STOP, stem } from './recall.mjs';

export const DEFAULTS = { min: 3, top: 10 };
const MIN_NOTES = 8;
const MIN_WORD_CHARS = 3;
const ENGINE_FOLDERS = ['skills-learned', 'skill-evals', 'kg']; // kg/ holds the engine's own fact tables: their column words ("object", "valid") would otherwise be the top topic of every vault that has facts
const SNIPPET_CHARS = 160;
const MERGE_OVERLAP = 0.5;
const BIGRAM_BONUS = 1.5;
const SINGLE_FACTOR = 0.7;
const TEMPLATE_SHARE = 0.6;
const LONE_WORD_FACTOR = 0.3; // a topic whose only evidence is one single word (no two words side by side, no second word of the same notes)
const MAX_SEEDS = 3000;

const strip = (text) => text
  .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
  .replace(/^\s*(```|~~~)[\s\S]*?^\s*\1.*$/gm, ' ')
  .replace(/`[^`\n]*`/g, ' ')
  .replace(/\]\([^)\n]*\)/g, ']')
  .replace(/https?:\/\/\S+/g, ' ')
  .normalize('NFC');

/** The sentences of a note as lists of content words (a stop word or a short one ends nothing: it is skipped, so two words around it are still next to each other). */
function sentences(text) {
  return strip(text).toLowerCase().split(/[.!?;:\n]+/).map((s) => (s.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [])
    .map((w) => stem(w.replace(/['’-]+$/, '')))
    .filter((w) => w.length >= MIN_WORD_CHARS && !STOP[w] && !/^\d+$/.test(w))).filter((s) => s.length > 0);
}

const titleOf = (body, rel) => (/^#\s+(.+)$/m.exec(body)?.[1] ?? rel.split('/').pop().replace(/\.md$/i, '')).trim().toLowerCase();
const oneLine = (s) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * The topics of a vault. `min`: fewest notes a topic must hold (default 3). `top`: how many to return (default 10).
 * @returns {{scanned, mined, unread, min, enough, count, clusters: {theme, terms, notes: {path, title, modified}[], score, example}[]}}
 */
export function dream(root, { min = DEFAULTS.min, top = DEFAULTS.top } = {}) {
  const rules = loadRules(root);
  const files = walk(root, [...rules.ignore, ...ENGINE_FOLDERS]);
  const { bodies, unread } = readNotes(files);
  const docs = [];
  for (const f of files) {
    if (bodies[f.rel] === undefined) continue;
    const sents = sentences(bodies[f.rel]);
    if (sents.length === 0) continue;
    docs.push({ rel: f.rel, abs: f.abs, title: titleOf(bodies[f.rel], f.rel), sents, body: bodies[f.rel] });
  }
  const n = docs.length;
  const base = { scanned: files.length, mined: n, unread, min, top, enough: n >= MIN_NOTES };
  if (n < MIN_NOTES) return { ...base, count: 0, clusters: [] };

  // A topic of a few notes is not a topic of a large part of the vault: a word in more than this many notes is the vault's own vocabulary.
  const cap = Math.max(min, Math.min(Math.floor(n * 0.15), 40));
  const wordNotes = new Map();
  docs.forEach((d, i) => { for (const w of new Set(d.sents.flat())) (wordNotes.get(w) ?? wordNotes.set(w, new Set()).get(w)).add(i); });
  const usable = (w) => { const k = wordNotes.get(w)?.size ?? 0; return k >= min && k <= cap; };

  const terms = new Map(); // term -> Set of note indexes
  const add = (t, i) => (terms.get(t) ?? terms.set(t, new Set()).get(t)).add(i);
  docs.forEach((d, i) => {
    for (const s of d.sents) {
      for (let j = 0; j < s.length; j++) {
        if (usable(s[j])) add(s[j], i);
        if (j + 1 < s.length && usable(s[j]) && usable(s[j + 1])) add(`${s[j]} ${s[j + 1]}`, i);
      }
    }
  });

  const seeds = [];
  for (const [t, set] of terms) {
    const k = set.size;
    if (k < min || k > cap) continue;
    seeds.push({ term: t, set, score: k * Math.log(n / k) * (t.includes(' ') ? BIGRAM_BONUS : SINGLE_FACTOR) });
  }
  seeds.sort((a, b) => b.score - a.score || a.term.localeCompare(b.term));
  // Grouping compares every candidate with every group: on 16000 real notes (33505 topics) that took 149 s. Only the best candidates can reach the first topics.
  seeds.length = Math.min(seeds.length, MAX_SEEDS);

  const jaccard = (a, b) => { let inter = 0; for (const x of a) if (b.has(x)) inter++; return inter / (a.size + b.size - inter); };
  const clusters = [];
  for (const s of seeds) {
    const home = clusters.find((c) => jaccard(c.set, s.set) >= MERGE_OVERLAP);
    if (home) {
      for (const x of s.set) home.set.add(x);
      home.score += s.score;
      home.seeds += 1;
      if (home.terms.length < 4) home.terms.push(s.term);
    } else {
      clusters.push({ set: new Set(s.set), terms: [s.term], score: s.score, seeds: 1 });
    }
  }

  const out = [];
  for (const c of clusters) {
    const idx = [...c.set];
    const titles = new Map();
    for (const i of idx) titles.set(docs[i].title, (titles.get(docs[i].title) ?? 0) + 1);
    if (Math.max(...titles.values()) / idx.length >= TEMPLATE_SHARE) continue; // a template, not a topic
    const lead = c.terms[0];
    const words = lead.split(' ');
    const example = oneLine(idx.map((i) => docs[i].body.split(/\r?\n/).find((l) => { const low = l.toLowerCase(); return words.every((w) => low.includes(w.slice(0, Math.max(3, w.length - 1)))); })).find(Boolean) ?? '').slice(0, SNIPPET_CHARS);
    out.push({
      theme: lead,
      terms: c.terms,
      notes: idx.map((i) => ({ path: docs[i].rel, title: docs[i].title, modified: fs.statSync(docs[i].abs).mtime.toISOString().slice(0, 10) })).sort((a, b) => a.path.localeCompare(b.path)),
      score: Math.round(c.score * (c.seeds === 1 && !c.terms[0].includes(' ') ? LONE_WORD_FACTOR : 1) * 10) / 10,
      example,
    });
  }
  out.sort((a, b) => b.score - a.score || a.theme.localeCompare(b.theme));
  return { ...base, count: out.length, clusters: out.slice(0, top) };
}

/** The report as a person reads it. */
export function dreamLines(r) {
  if (!r.enough) return [`only ${r.mined} readable notes: fewer than ${MIN_NOTES} is too few to say what comes back (nothing was changed)`];
  const out = [`${r.count} topic(s) that come back in ${r.mined} notes (at least ${r.min} notes each; nothing was written):`];
  r.clusters.forEach((c, i) => {
    out.push(`${i + 1}. ${c.theme}  (${c.notes.length} notes; also: ${c.terms.slice(1).join(', ') || '-'})`);
    for (const note of c.notes) out.push(`     ${note.path}  ${note.modified}`);
    if (c.example) out.push(`     e.g. ${c.example}`);
  });
  if (r.unread.length) out.push(`${r.unread.length} note(s) could not be read: ${r.unread.slice(0, 3).map((u) => u.path).join(', ')}`);
  return out;
}
