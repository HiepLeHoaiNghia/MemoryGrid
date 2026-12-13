// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 23, threshold T55); living-docs-exempt — the "Giống nhau" filter of the care page, described in the plan
// What the care page does with the groups of notes that say nearly the same thing, without the page.

export interface DuplicateGroup {
  paths: string[];
}

export interface SimilarGroup {
  notes: { path: string; title: string }[];
  similarity: { min: number; max: number };
  shared_terms: string[];
}

/** The groups of similar notes that are not already an exact copy listed as "Trùng hệt": a pair must not be on the page twice. */
export function similarOnly<T extends { notes: { path: string }[] }>(groups: readonly T[], duplicates: readonly DuplicateGroup[]): T[] {
  const copies = duplicates.map((d) => new Set(d.paths));
  return groups.filter((g) => !copies.some((c) => g.notes.length > 0 && g.notes.every((n) => c.has(n.path))));
}

export interface Piece {
  text: string;
  /** The number is in this note and not (as often) in the other one. */
  mark: boolean;
}

const NUMBER = /\d+(?:[.,]\d+)*/g;

/** The text cut into pieces, with the numbers that differ from `other` marked: "25000" in one note and "20000" in the other are both marked, a number both notes have is not. */
export function markNumbers(text: string, other: string): Piece[] {
  const left = new Map<string, number>();
  for (const n of other.match(NUMBER) ?? []) left.set(n, (left.get(n) ?? 0) + 1);
  const pieces: Piece[] = [];
  let at = 0;
  for (const m of text.matchAll(NUMBER)) {
    const start = m.index ?? 0;
    const has = left.get(m[0]) ?? 0;
    if (has > 0) left.set(m[0], has - 1);
    if (start > at) pieces.push({ text: text.slice(at, start), mark: false });
    pieces.push({ text: m[0], mark: has === 0 });
    at = start + m[0].length;
  }
  if (at < text.length) pieces.push({ text: text.slice(at), mark: false });
  return pieces;
}
