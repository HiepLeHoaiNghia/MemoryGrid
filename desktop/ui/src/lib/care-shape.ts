// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, installed-app finding); living-docs-exempt — described in the plan
// The care screen draws what `mg memory hygiene`, `review` and `consolidate` answer. An older `mg` (the checkout the private app reads has not got the newer commands yet) answers the same
// route with another shape, and drawing it threw an error that blanked the whole window (the owner's screenshot, 2026-12-06). These checks say "not the shape this screen draws" in a sentence.

import { t } from './i18n/core.ts';

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** The report of `mg memory hygiene` of the vaults: rules, counts and the four lists. */
export function isHygieneReport(x: unknown): boolean {
  return (
    isObject(x) &&
    isObject(x.rules) &&
    isObject(x.counts) &&
    typeof x.scanned === 'number' &&
    Array.isArray(x.broken_links) &&
    Array.isArray(x.duplicates) &&
    Array.isArray(x.stale) &&
    Array.isArray(x.unread)
  );
}

/** The answer of `mg memory consolidate`: groups of notes that say nearly the same, each with its similarity. */
export function isConsolidation(x: unknown): boolean {
  return (
    isObject(x) &&
    Array.isArray(x.clusters) &&
    typeof x.enough === 'boolean' &&
    typeof x.min_notes === 'number' &&
    x.clusters.every((g) => isObject(g) && Array.isArray(g.notes) && isObject(g.similarity) && Array.isArray(g.shared_terms))
  );
}

export const OLD_MG = t('Màn này cần công cụ quét ghi chú ở phiên bản mới, mà bản app đang dùng chưa có. Các màn khác vẫn dùng bình thường. Khi công cụ được cập nhật, bấm "Quét lại" là xong, không cần làm gì thêm.');
