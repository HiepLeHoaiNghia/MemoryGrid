// plan-exempt — plans/261218-app-identity/plan.md (Phase 1, thresholds T4 and T5); living-docs-exempt — see the plan
import { t } from './i18n/core.ts';

/** What `GET /api/update-check` answers. `url` is the page of the release (or of the releases when the check failed). */
export interface UpdateAnswer {
  status: 'latest' | 'available' | 'ahead' | 'error';
  current: string | null;
  latest: string | null;
  url: string | null;
  error: string | null;
}

const STATUSES = ['latest', 'available', 'ahead', 'error'] as const;

const asText = (v: unknown): string | null | undefined => (v === null || v === undefined ? null : typeof v === 'string' ? v : undefined);

/** The answer of the server, or an error answer when it is not one the page can read: the page never guesses a state. */
export function parseUpdateAnswer(data: unknown): UpdateAnswer {
  const bad = (error: string): UpdateAnswer => ({ status: 'error', current: null, latest: null, url: null, error });
  if (typeof data !== 'object' || data === null) return bad('answer not readable');
  const d = data as Record<string, unknown>;
  const status = STATUSES.find((s) => s === d.status);
  const current = asText(d.current);
  const latest = asText(d.latest);
  const url = asText(d.url);
  const error = asText(d.error);
  if (!status || current === undefined || latest === undefined || url === undefined || error === undefined) return bad('answer not readable');
  return { status, current, latest, url, error };
}

/** The sentence under the button. */
export function updateLine(a: UpdateAnswer): string {
  const current = a.current ?? '?';
  const latest = a.latest ?? '?';
  switch (a.status) {
    case 'latest':
      return t('Bạn đang dùng bản mới nhất ({current})', { current });
    case 'available':
      return t('Có bản mới {latest} (đang dùng {current})', { latest, current });
    case 'ahead':
      return t('Bản đang dùng ({current}) mới hơn bản đã phát hành ({latest})', { current, latest });
    default:
      return t('Không kiểm tra được: {error}', { error: a.error ?? '?' });
  }
}
