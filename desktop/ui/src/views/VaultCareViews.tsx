// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 8, thresholds T12 and T12b; Phase 23, threshold T55); living-docs-exempt — a view of the engine app, described in the plan
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../lib/api';
import { LessonPanel } from './CareViews';
import { t, tn } from '../lib/i18n/core.ts';

const ghost = 'rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50';
const card = 'rounded-lg border border-white/10 bg-white/[0.03] p-4';

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

interface Topic {
  theme: string;
  terms: string[];
  notes: { path: string; title: string; modified: string }[];
  example: string;
}

interface Topics {
  mined: number;
  min: number;
  enough: boolean;
  count: number;
  clusters: Topic[];
}

/** The topics that keep coming back in the person's own notes, from `mg memory dream`: words the notes share, no model, no key, nothing written. It opens in the right-hand panel of the care page. */
export function RecurringTopics() {
  const [result, setResult] = useState<Topics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setResult(await callApi<Topics>('/api/dream'));
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-slate-100">{t('Chủ đề lặp lại')}</h2>
          <p className="text-[11px] text-slate-400">
            {t('Những việc cứ quay lại trong ghi chú của bạn: ít nhất {min} ghi chú cùng nhắc tới những từ này. Chạy trên máy bạn, không gọi mô hình, không sửa ghi chú nào. Chưa viết bài học giúp bạn: bước đó đến sau, khi đã thấy các chủ đề này có dùng được không.', { min: result?.min ?? 3 })}
          </p>
        </div>
        <button type="button" className={ghost} onClick={() => void load()} disabled={loading}>
          {loading ? t('Đang tìm…') : t('Tìm lại')}
        </button>
      </header>
      {error && <p className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">{error}</p>}
      {result && !result.enough && <p className={`${card} text-xs text-amber-300/90`}>{t('Kho của bạn mới có {mined} ghi chú đọc được; cần ít nhất 8 thì mới thấy được việc nào lặp lại.', { mined: result.mined })}</p>}
      {result && result.enough && result.count === 0 && <p className={`${card} text-xs text-emerald-300/80`}>{t('Chưa thấy chủ đề nào lặp lại trong {mined} ghi chú.', { mined: result.mined })}</p>}
      {result?.clusters.map((c, i) => (
        <section key={c.notes.map((n) => n.path).join('|')} className={card}>
          <h3 className="mb-1 text-sm font-semibold text-slate-100">
            {c.theme} <span className="font-mono text-xs text-slate-400">{tn(c.notes.length, '({n} ghi chú)', '({n} note)', '({n} notes)')}</span>
          </h3>
          {c.terms.length > 1 && <p className="mb-2 text-[11px] text-slate-500">{t('Cũng có: {terms}', { terms: c.terms.slice(1).join(', ') })}</p>}
          <ul className="flex flex-col gap-1 font-mono text-[12px] text-slate-300">
            {c.notes.map((n) => (
              <li key={n.path}>
                {n.path} <span className="text-slate-500">{n.modified}</span>
              </li>
            ))}
          </ul>
          {c.example && <p className="mt-2 text-[11px] text-slate-400">{t('Ví dụ: {example}', { example: c.example })}</p>}
          <LessonPanel rank={i + 1} />
        </section>
      ))}
    </div>
  );
}
