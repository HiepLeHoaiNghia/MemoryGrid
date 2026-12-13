// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 21, threshold T45); living-docs-exempt — the bulk selection of the hygiene page, described in the plan
// What the check boxes of the hygiene page do, without the page: which rows are chosen, and how many notes go in one request.

/** The engine takes at most this many notes in one `/api/review/renew` request (`MAX_PATHS` in `engine_care.rs`). */
export const RENEW_BATCH = 200;

/** The same list without a path that appears twice, in first-seen order. */
export function uniq(paths: readonly string[]): string[] {
  return [...new Set(paths)];
}

/** The list cut into requests of at most `size` (never an empty request). Duplicates are removed first: one note is renewed once. */
export function batches(paths: readonly string[], size: number = RENEW_BATCH): string[][] {
  const one = uniq(paths);
  const out: string[][] = [];
  for (let i = 0; i < one.length; i += size) out.push(one.slice(i, i + size));
  return out;
}

/** How many of the chosen rows are on screen now. A row hidden by the filter is not counted: the number on the button is what a click will change. */
export function chosenVisible(visible: readonly string[], chosen: ReadonlySet<string>): number {
  return uniq(visible).filter((p) => chosen.has(p)).length;
}

/** The paths a click on the bulk button sends: the chosen rows that are on screen, in the order of the list. */
export function toRenew(visible: readonly string[], chosen: ReadonlySet<string>): string[] {
  return uniq(visible).filter((p) => chosen.has(p));
}

/** "Chọn tất cả": when every row on screen is chosen it clears them, otherwise it chooses exactly the rows on screen. Rows that are not on screen keep their state. */
export function toggleAll(visible: readonly string[], chosen: ReadonlySet<string>): Set<string> {
  const rows = uniq(visible);
  const next = new Set(chosen);
  const all = rows.length > 0 && rows.every((p) => chosen.has(p));
  for (const p of rows) {
    if (all) next.delete(p);
    else next.add(p);
  }
  return next;
}

/** One row's box. */
export function toggleOne(chosen: ReadonlySet<string>, path: string): Set<string> {
  const next = new Set(chosen);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  return next;
}
