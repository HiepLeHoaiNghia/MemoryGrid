// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 22f, threshold T52); living-docs-exempt — the import and export of a preset on the Features tab, described in the plan
// What the import and export dialogs do with what the person typed or chose, without the page.

import { t } from './i18n/core.ts';

/** The server takes at most this many names, each one line of at most this many characters (`names_ok` in `features.rs`). */
export const MAX_NAMES = 200;
export const MAX_NAME_LENGTH = 200;

/** One name per line: trimmed, blank lines dropped, a name typed twice (any letter case) kept once, in the order typed. */
export function parseNames(text: string): { names: string[]; error: string | null } {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const name = line.trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    names.push(name);
  }
  if (names.length > MAX_NAMES) return { names, error: t('Tối đa {n} tên.', { n: MAX_NAMES }) };
  const long = names.find((n) => n.length > MAX_NAME_LENGTH);
  if (long) return { names, error: t('Một tên dài quá {n} ký tự: {name}...', { n: MAX_NAME_LENGTH, name: long.slice(0, 30) }) };
  // eslint-disable-next-line no-control-regex
  if (names.some((n) => /[\u0000-\u001f\u007f]/.test(n))) return { names, error: t('Tên không được chứa ký tự điều khiển.') };
  return { names, error: null };
}

/** The folder an export creates: the one the person chose plus the preset id, with no doubled slash. */
export function exportDest(chosen: string, id: string): string {
  return `${chosen.replace(/\/+$/, '')}/${id}`;
}

/** Whether the refusal of a preview is only that the person already has something with the same id (then "replace" is a real choice). */
export function canReplace(refused: readonly string[]): boolean {
  return refused.length > 0 && refused.every((r) => r.includes('nothing is overwritten unless you say so'));
}
