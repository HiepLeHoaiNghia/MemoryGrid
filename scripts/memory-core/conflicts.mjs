// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18, threshold T27); living-docs-exempt — see the plan
// `mg memory conflicts`: where the notes of a vault may disagree. Read only; no model, no key, no network.
// It does NOT understand sentences, so it never says that two notes contradict each other. It catches the two kinds of difference a program can see without reading:
//   facts   the facts of the knowledge graph (mg memory kg): one subject and one predicate with two different values at the same time. Several values can be right
//           for some predicates (a person can "know" many people), so each one is a question for the person, not a verdict.
//   notes   two notes of the same group (the groups of `mg memory consolidate`: they say nearly the same thing) whose numbers differ: "the deploy takes 15 minutes" in one,
//           "40 minutes" in the other. Dates, years, headings, list numbers and code are not counted, because those differ between notes that agree.
import fs from 'node:fs';
import path from 'node:path';
import { consolidate } from './consolidate.mjs';
import { createCaptureKg } from './tier0/capture-kg.mjs';

const MAX_GROUP_NOTES = 12; // a group this large is a theme, not a repeated note; its pairs would be noise (and 66 pairs)
const MAX_SHOWN_NUMBERS = 6;
export const DEFAULT_TOP = 20;

const norm = (s) => String(s ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const overlap = (a, b) => (a.valid_from ?? '0000-00-00') <= (b.valid_to ?? '9999-99-99') && (b.valid_from ?? '0000-00-00') <= (a.valid_to ?? '9999-99-99');

/** Facts that hold two different values for one subject and predicate during the same time. */
export function factConflicts(root) {
  const { facts } = createCaptureKg({ root, reindexPaths: () => [] }).kgList();
  const groups = new Map();
  for (const f of facts) {
    const key = `${norm(f.subject)}\u0000${norm(f.predicate)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  const found = [];
  for (const g of groups.values()) {
    const clash = new Set();
    for (let i = 0; i < g.length; i++) {
      for (let j = i + 1; j < g.length; j++) {
        if (norm(g[i].object) !== norm(g[j].object) && overlap(g[i], g[j])) { clash.add(i); clash.add(j); }
      }
    }
    if (clash.size) found.push({ subject: g[0].subject, predicate: g[0].predicate, values: [...clash].sort((a, b) => a - b).map((i) => ({ object: g[i].object, valid_from: g[i].valid_from, valid_to: g[i].valid_to })) });
  }
  return found.sort((a, b) => `${norm(a.subject)}|${norm(a.predicate)}`.localeCompare(`${norm(b.subject)}|${norm(b.predicate)}`));
}

/** The numbers a note states: no front matter, headings, code, dates, years, or numbers that only number a list. */
export function numbersOf(text) {
  let fenced = false;
  const out = new Set();
  for (const raw of text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) { fenced = !fenced; continue; }
    if (fenced || /^\s*#/.test(raw)) continue;
    const line = raw.replace(/`[^`]*`/g, ' ').replace(/^\s*\d+[.)]\s+/, ' ').replace(/\d{4}[-/.]\d{2}[-/.]\d{2}/g, ' ').replace(/\b\d{1,2}[:h]\d{2}\b/g, ' ');
    for (const m of line.matchAll(/(?<![\p{L}\p{N}_.-])\d+(?:[.,]\d+)?(?![\p{N}_-]|[.,]\d)/gu)) {
      const n = m[0].replace(',', '.');
      if (/^(19|20|21)\d\d$/.test(n)) continue;
      out.add(String(Number(n)));
    }
  }
  return out;
}

const lineWith = (text, nums) => {
  for (const l of text.split('\n')) {
    const here = numbersOf(l);
    if (nums.some((n) => here.has(n))) return l.replace(/\s+/g, ' ').trim().slice(0, 160);
  }
  return '';
};

/** Pairs of notes of one group whose numbers differ on both sides. */
export function noteConflicts(root, { similarity, top = DEFAULT_TOP } = {}) {
  const groups = consolidate(root, { similarity });
  if (!groups.enough) return { enough: false, compared: groups.compared, min_notes: groups.min_notes, total: 0, pairs: [] };
  const real = fs.realpathSync(root);
  const pairs = [];
  for (const c of groups.clusters) {
    if (c.notes.length > MAX_GROUP_NOTES) continue;
    const text = {};
    const nums = {};
    for (const n of c.notes) {
      text[n.path] = fs.readFileSync(path.join(real, n.path), 'utf8');
      nums[n.path] = numbersOf(text[n.path]);
    }
    for (let i = 0; i < c.notes.length; i++) {
      for (let j = i + 1; j < c.notes.length; j++) {
        const a = c.notes[i].path;
        const b = c.notes[j].path;
        const onlyA = [...nums[a]].filter((x) => !nums[b].has(x)).sort((x, y) => x - y);
        const onlyB = [...nums[b]].filter((x) => !nums[a].has(x)).sort((x, y) => x - y);
        if (!onlyA.length || !onlyB.length) continue;
        pairs.push({ differing: onlyA.length + onlyB.length, similarity: c.similarity.min, a, b, a_only: onlyA.slice(0, MAX_SHOWN_NUMBERS), b_only: onlyB.slice(0, MAX_SHOWN_NUMBERS), a_line: lineWith(text[a], onlyA), b_line: lineWith(text[b], onlyB) });
      }
    }
  }
  pairs.sort((x, y) => x.differing - y.differing || y.similarity - x.similarity || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  return { enough: true, compared: groups.compared, groups: groups.count, total: pairs.length, pairs: pairs.slice(0, top) };
}

/** `{ facts: [...], notes: { enough, pairs } }`. Writes nothing. */
export function conflicts(root, opts = {}) {
  return { facts: factConflicts(root), notes: noteConflicts(root, opts) };
}

/** The lines `mg memory conflicts` prints. */
export function conflictLines(r) {
  const out = [];
  out.push(r.facts.length ? `${r.facts.length} fact(s) with two different values at the same time (fine if the predicate can hold several values; otherwise one of them is out of date):` : 'no fact has two different values at the same time');
  for (const f of r.facts) out.push(`  ${f.subject} | ${f.predicate}: ${f.values.map((v) => `${v.object} (${v.valid_from ?? '...'} to ${v.valid_to ?? 'now'})`).join('  vs  ')}`);
  if (!r.notes.enough) out.push(`notes: ${r.notes.compared} note(s) were compared; at least ${r.notes.min_notes} notes of 20 words or more are needed to tell which ones say the same thing, so none was checked`);
  else {
    out.push(r.notes.total ? `${r.notes.total} pair(s) of notes that say nearly the same thing with different numbers (a difference in numbers, not proof that they contradict each other); the ${r.notes.pairs.length} with the fewest different numbers first:` : `no pair of notes that say nearly the same thing has different numbers (${r.notes.compared} notes compared)`);
    for (const p of r.notes.pairs) out.push(`  ${p.a}  [${p.a_only.join(', ')}]  vs  ${p.b}  [${p.b_only.join(', ')}]`, `      ${p.a_line}`, `      ${p.b_line}`);
  }
  return out;
}
