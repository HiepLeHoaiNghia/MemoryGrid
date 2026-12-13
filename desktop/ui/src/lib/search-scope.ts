// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 48, threshold T134). living-docs-exempt — a pure helper of the top search box, described in the plan.
import type { ActiveTab } from '../components/layout/ShellLayout';
import { t } from './i18n/core.ts';

/**
 * What the one box at the top of the app means on a page.
 *  - `notes`: the page is about notes (the map and the search): the text searches the vaults, as it always did.
 *  - `filter`: the page is a table (facts, skills, features, tools): the text filters that table, and the page has no box of its own.
 *  - `jump`: the page has nothing to filter (care, connections, status…): typing sends the person to the notes search with that text.
 */
export type SearchKind = 'notes' | 'filter' | 'jump';
export interface SearchScope { kind: SearchKind; placeholder: string }

const NOTES = t('Tìm trong các kho ghi chú... (⌘K)');
const FILTERS: Partial<Record<ActiveTab, string>> = {
  facts: t('Lọc sự thật... (⌘K)'),
  skills: t('Lọc kỹ năng... (⌘K)'),
  features: t('Lọc chức năng... (⌘K)'),
  tools: t('Lọc công cụ... (⌘K)'),
};

export function searchScopeOf(tab: ActiveTab): SearchScope {
  if (tab === 'search' || tab === 'brain') return { kind: 'notes', placeholder: NOTES };
  const filter = FILTERS[tab];
  if (filter) return { kind: 'filter', placeholder: filter };
  return { kind: 'jump', placeholder: NOTES };
}

/** Does the text in the box survive a change of page? Only between the pages that share one notes search (the map and the search), so a facts filter never leaks into the skills table. */
export function keepsQuery(from: ActiveTab, to: ActiveTab): boolean {
  return from === to || (searchScopeOf(from).kind === 'notes' && searchScopeOf(to).kind === 'notes');
}

/** Whether a table row stays under the text of the box: any of its fields holds the text, without case; an empty text keeps every row. */
export function toolMatches(query: string, ...fields: (string | null | undefined)[]): boolean {
  const q = query.trim().toLowerCase();
  if (q === '') return true;
  return fields.some((f) => typeof f === 'string' && f.toLowerCase().includes(q));
}
