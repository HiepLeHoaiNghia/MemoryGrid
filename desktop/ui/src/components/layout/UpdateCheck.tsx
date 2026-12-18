// plan-exempt — plans/261218-app-identity/plan.md (Phase 1, T4); living-docs-exempt — see the plan
import { useState } from 'react';
import { API_BASE } from '../../lib/base';
import { parseUpdateAnswer, updateLine, type UpdateAnswer } from '../../lib/update-check.ts';
import { t } from '../../lib/i18n/core.ts';

/** Asks the app's own server, which asks GitHub. A server that does not answer is an error answer, not an exception. */
async function checkForUpdate(): Promise<UpdateAnswer> {
  try {
    const res = await fetch(`${API_BASE}/api/update-check`);
    if (!res.ok) return { status: 'error', current: null, latest: null, url: null, error: `server answered ${res.status}` };
    return parseUpdateAnswer(await res.json());
  } catch {
    return { status: 'error', current: null, latest: null, url: null, error: 'the app did not answer' };
  }
}
/** The "Check for updates" button of the footer, and its answer. It only tells and links: the link opens the page of the release in the browser. */
export function UpdateCheck() {
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<UpdateAnswer | null>(null);

  const run = async () => {
    setBusy(true);
    setAnswer(await checkForUpdate());
    setBusy(false);
  };

  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        onClick={run}
        disabled={busy}
        className="rounded px-1.5 py-0.5 text-slate-400 hover:bg-white/[0.06] hover:text-slate-200 disabled:opacity-60"
      >
        {busy ? t('Đang kiểm tra...') : t('Kiểm tra cập nhật')}
      </button>
      {answer && !busy && (
        <span role="status" className={answer.status === 'available' ? 'text-emerald-400' : answer.status === 'error' ? 'text-amber-400' : 'text-slate-400'}>
          {updateLine(answer)}
          {answer.url && (answer.status === 'available' || answer.status === 'error') && (
            <>
              {' '}
              <a href={answer.url} target="_blank" rel="noreferrer" className="underline hover:text-slate-200">
                {answer.status === 'available' ? t('Mở trang tải') : t('Mở trang bản phát hành')}
              </a>
            </>
          )}
        </span>
      )}
    </span>
  );
}
