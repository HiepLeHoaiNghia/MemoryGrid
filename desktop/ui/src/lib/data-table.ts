// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, threshold T89); living-docs-exempt — pure helpers of the one table frame, described in the plan
// The pure part of the table frame every page with a table uses: sorting, the counts of the filter chips, and the groups of one page of rows.

export type SortDir = 'asc' | 'desc';

export interface Chip<Row> {
  id: string;
  label: string;
  /** which rows this chip keeps */
  keep: (row: Row) => boolean;
}

export interface PageGroup<Row> {
  name: string;
  /** the rows of the group that are on this page, in page order */
  rows: Row[];
  /** how many rows the whole group has under the current filter (not only on this page) */
  all: number;
  /** how many of them are on this page */
  shown: number;
}

/** A stable sort. An empty string, `null` and `undefined` go last in BOTH directions. Numbers compare as numbers, strings with `localeCompare` (the language of the screen). */
export function sortRows<Row>(rows: readonly Row[], pick: (row: Row) => string | number | null | undefined, dir: SortDir): Row[] {
  const empty = (v: unknown) => v === null || v === undefined || v === '';
  return rows
    .map((row, index) => ({ row, index, v: pick(row) }))
    .sort((a, b) => {
      if (empty(a.v) || empty(b.v)) {
        if (empty(a.v) && empty(b.v)) return a.index - b.index;
        return empty(a.v) ? 1 : -1;
      }
      const base = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v), 'vi');
      return dir === 'asc' ? base : -base; // ties keep their order: Array.prototype.sort is stable
    })
    .map((x) => x.row);
}

/** The count behind each chip, over ALL rows (the number on a chip does not change when another chip is picked). */
export function chipCounts<Row>(rows: readonly Row[], chips: readonly Chip<Row>[]): Record<string, number> {
  return Object.fromEntries(chips.map((chip) => [chip.id, rows.filter(chip.keep).length]));
}

/** The groups of ONE page, in the order they first appear on it. `filtered` is every row under the current filter (all pages): it gives each group its full size. */
export function groupPage<Row>(pageRows: readonly Row[], filtered: readonly Row[], key: (row: Row) => string): PageGroup<Row>[] {
  const sizes = new Map<string, number>();
  for (const row of filtered) sizes.set(key(row), (sizes.get(key(row)) ?? 0) + 1);
  const groups = new Map<string, Row[]>();
  for (const row of pageRows) {
    const name = key(row);
    const list = groups.get(name);
    if (list) list.push(row);
    else groups.set(name, [row]);
  }
  return [...groups.entries()].map(([name, rows]) => ({ name, rows, all: sizes.get(name) ?? rows.length, shown: rows.length }));
}
