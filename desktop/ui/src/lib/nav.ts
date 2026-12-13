// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 21, threshold T43; Phase 24, threshold T57); living-docs-exempt — the navigation of both apps, described in the plan
// The side bar of the private app and of the engine app: the same four groups. One list serves both the side bar and the keys ⌘1 to ⌘9, so the two cannot disagree.
// An entry the server does not serve is left out, so the private app shows the tools and the source connections (P-1 of the round g4: inside the group nearest in meaning) and the engine app shows the agent screen.
// The map, recent notes and new note are not entries: they are modes of the Notes screen (the entry `search`).

export interface NavGroup {
  name: string;
  ids: readonly string[];
}

import { t } from './i18n/core.ts';

export const NAV: readonly NavGroup[] = [
  { name: t('Ghi chú'), ids: ['search', 'facts', 'import', 'progress'] }, // plan-exempt — plans/261210-progress-screen/plan.md (Phase 2, T301 f)
  { name: t('Chăm sóc'), ids: ['hygiene'] },
  { name: t('Kỹ năng và chức năng'), ids: ['skills', 'features', 'tools'] },
  { name: t('Kết nối'), ids: ['assistants', 'connect', 'connections', 'status'] },
];

/** One name per screen, Vietnamese, used by the side bar and by the title of the page, so the two cannot disagree (round g5, T-1 = A). */
export const TITLES = {
  assistants: t('Tích hợp trợ lý'),
  progress: t('Tiến độ'),
  facts: t('Sự thật'),
  hygiene: t('Chăm sóc ghi chú'),
  skills: t('Kỹ năng'),
  skillHealth: t('Sức khỏe kỹ năng'),
  audit: t('Kiểm toán tri thức'),
  consolidation: t('Củng cố bằng mô hình'),
  semantic: t('Tìm theo nghĩa'),
} as const;

/** The groups to draw, from the tabs the server serves: an id that is not served is left out, and a group left empty is left out. */
export function navGroups(served: readonly string[]): NavGroup[] {
  const have = new Set(served);
  return NAV.map((g) => ({ name: g.name, ids: g.ids.filter((id) => have.has(id)) })).filter((g) => g.ids.length > 0);
}

/** The entries top to bottom: the order of ⌘1 to ⌘9. */
export function navOrder(served: readonly string[]): string[] {
  return navGroups(served).flatMap((g) => g.ids);
}

/** The entry that ⌘<digit> opens (digit 1 to 9), or undefined. */
export function tabForShortcut(served: readonly string[], digit: number): string | undefined {
  if (!Number.isInteger(digit) || digit < 1 || digit > 9) return undefined;
  return navOrder(served)[digit - 1];
}
