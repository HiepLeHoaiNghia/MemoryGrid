// plan-exempt — plans/261125-mg-intake-recall-polish/plan.md (stream C1 and C3b; the plan is in PR #503).
import { API_BASE, PORT } from './base';
import { t } from './i18n/core.ts';
/** The error a call throws when the person pressed "Dừng" (Phase 27, threshold T74): it is not a failure and must not be shown as one. */
export class Stopped extends Error {
  constructor() {
    super(t('đã dừng'));
  }
}
export const isStopped = (e: unknown): boolean => e instanceof Stopped;
/** A call to the local runtime that never fails silently: an unreachable server or a bad status throws an Error with a sentence a person can read. The caller states the type it expects. */
export async function callApi<T = unknown>(path: string, opts: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: opts.method ?? 'GET',
      signal: opts.signal,
      headers: opts.body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  } catch {
    if (opts.signal?.aborted) throw new Stopped();
    throw new Error(t('không kết nối được tới ứng dụng nền (cổng {port})', { port: PORT }));
  }
  let text: string;
  try {
    text = await res.text();
  } catch {
    if (opts.signal?.aborted) throw new Stopped();
    throw new Error(t('câu trả lời của ứng dụng nền bị cắt giữa chừng'));
  }
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    let reason = text.slice(0, 120);
    if (data && typeof data === 'object' && 'error' in data) reason = String(data.error);
    throw new Error(`${res.status}${reason ? ` ${reason}` : ''}`);
  }
  const parsed: unknown = data;
  return parsed as T; // the caller states the shape it expects; the runtime's own handlers define it
}
