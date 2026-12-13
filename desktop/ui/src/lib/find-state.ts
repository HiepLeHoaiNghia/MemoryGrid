// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 25, threshold T62); living-docs-exempt — the states of the search screen, described in the plan
// What the search screen says. Before this, an empty box said "no document found", which is a claim about a search nobody made (the owner's first screenshot).

export type FindState = 'empty' | 'searching' | 'results' | 'none';

/** `empty`: nothing typed, show how to start and the recent notes. `searching`: a query is running. `results`: there are results. `none`: a query ran and found nothing. */
export function findState({ query, loading, count }: { query: string; loading: boolean; count: number }): FindState {
  if (count > 0) return 'results';
  if (query.trim() === '') return 'empty';
  return loading ? 'searching' : 'none';
}

/** The recent notes the empty search screen lists: at most this many, so the screen does not turn into a second list screen. */
export const RECENT_SHOWN = 4;
