// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Question sets. Two shapes are accepted:
//   judged : { id, text, lang?, relevant: [{ path, grade }] }   grade 1..3, from pooled judging
//   legacy : { id, text, lang?, gold: ["substring", ...] }      any path containing a substring is relevant
// The legacy shape reproduces the first 19-question experiment; the judged shape is the real dataset.
// Datasets describe private notes, so they live in the vault, never in this engine tree.

import fs from 'node:fs';

export function loadDataset(file) {
  const raw = fs.readFileSync(file, 'utf8').trim();
  const rows = file.endsWith('.jsonl')
    ? raw.split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : JSON.parse(raw);
  const out = [];
  const seen = new Set();
  for (const q of rows) {
    if (!q.id || !q.text) throw new Error(`dataset row without id/text: ${JSON.stringify(q).slice(0, 80)}`);
    if (seen.has(q.id)) throw new Error(`duplicate question id ${q.id}`);
    seen.add(q.id);
    if (!Array.isArray(q.relevant) && !Array.isArray(q.gold)) throw new Error(`question ${q.id} has neither relevant nor gold`);
    out.push(q);
  }
  return out;
}

/** Grade (0 = not relevant) of `path` for question `q`. */
export function gradeOf(q, path) {
  if (Array.isArray(q.relevant)) {
    const hit = q.relevant.find((r) => r.path === path);
    return hit ? Math.max(1, hit.grade ?? 1) : 0;
  }
  return q.gold.some((g) => path.includes(g)) ? 1 : 0;
}

/** Grades of all known-relevant documents (used as the ideal ranking for nDCG). */
export function allGrades(q, paths) {
  if (Array.isArray(q.relevant)) return q.relevant.map((r) => Math.max(1, r.grade ?? 1));
  return paths.filter((p) => gradeOf(q, p) > 0).map(() => 1);
}

/** A question is answerable when the corpus holds at least one relevant document. */
export function isAnswerable(q, paths) {
  return paths.some((p) => gradeOf(q, p) > 0);
}
