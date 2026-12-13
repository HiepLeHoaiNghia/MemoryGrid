// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 25, threshold T61); living-docs-exempt — pagination of the long tables, described in the plan
// A long table shows one page at a time. The person picks 10, 50 or 100 rows a page (round g5, P-1 = A); 50 is the default.

export const PAGE_SIZES = [10, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const DEFAULT_PAGE_SIZE: PageSize = 50;

export interface Page<T> {
  rows: T[];
  /** The page shown, counted from 1 (clamped into 1..pages). */
  page: number;
  pages: number;
  /** The first and last row shown, counted from 1 (0 and 0 for an empty list). */
  from: number;
  to: number;
  total: number;
}

/** The rows of one page. A page past the end gives the last page; an empty list gives one empty page. */
export function paginate<T>(rows: readonly T[], page: number, size: number): Page<T> {
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const at = Math.min(Math.max(1, Math.trunc(page) || 1), pages);
  const start = (at - 1) * size;
  const slice = rows.slice(start, start + size);
  return { rows: slice, page: at, pages, from: slice.length === 0 ? 0 : start + 1, to: start + slice.length, total };
}

/** The page that holds the first row of the page the person was on, once the page size changes: the row they were looking at stays on screen. */
export function pageAfterSizeChange(page: number, oldSize: number, newSize: number): number {
  const firstRow = (Math.max(1, page) - 1) * oldSize;
  return Math.floor(firstRow / newSize) + 1;
}
