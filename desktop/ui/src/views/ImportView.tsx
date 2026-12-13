// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 17, threshold T25); living-docs-exempt — new view of the engine app, described in the plan
import { useState } from 'react';
import { callApi } from '../lib/api';
import { t, getLang } from '../lib/i18n/core.ts';

const box = 'flex h-full flex-col gap-4 overflow-auto p-6 text-sm text-slate-200';
const ghost = 'rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50';
const primary = 'rounded-md border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50';
const card = 'rounded-lg border border-white/10 bg-white/[0.03] p-4';

interface ImportFile {
  path: string;
  status: 'copy' | 'already' | 'skip';
  target?: string;
  reason?: string;
}

interface ImportReport {
  source: string;
  into: string;
  apply: boolean;
  counts: { copy: number; already: number; skipped: number };
  files: ImportFile[];
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Copy the .md and .txt files of a folder into the notes: first a preview of every file, then the copy. Nothing is overwritten, nothing is changed in the folder that is read. */
export function ImportView() {
  const [folder, setFolder] = useState('');
  const [into, setInto] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);
  const [previewOf, setPreviewOf] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const key = `${folder}\n${into}`;
  const run = async (apply: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const out = await callApi<ImportReport>('/api/import', { method: 'POST', body: { folder, into: into.trim() || undefined, apply } });
      setReport(out);
      setPreviewOf(apply ? null : key);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const choose = async () => {
    setError(null);
    try {
      const picked = await callApi<{ path?: string; cancelled?: boolean }>(`/api/setup/choose-folder?lang=${getLang()}`, { method: 'POST' });
      if (picked.path) {
        setFolder(picked.path);
        setReport(null);
        setPreviewOf(null);
      }
    } catch (e) {
      setError(message(e));
    }
  };

  return (
    <div className={box}>
      <header>
        <h1 className="text-base font-semibold tracking-tight text-slate-100">{t('Nhập ghi chú từ một thư mục')}</h1>
        <p className="text-[11px] text-slate-400">
          {t('Chép các tệp .md và .txt của một thư mục (ví dụ bản xuất từ ứng dụng ghi chú khác) vào kho. Luôn xem trước trước khi chép. Không ghi đè tệp nào có sẵn, không đổi gì trong thư mục nguồn, tệp giống khóa bí mật bị loại. Tệp HTML, CSV và ảnh chưa được nhập.')}
        </p>
      </header>
      <section className={`${card} flex flex-col gap-3`}>
        <div className="flex gap-2">
          <input
            className="min-w-0 flex-1 rounded-md border border-white/15 bg-black/20 px-2 py-1.5 font-mono text-xs"
            placeholder={t('Đường dẫn thư mục nguồn')}
            value={folder}
            onChange={(e) => { setFolder(e.target.value); setReport(null); setPreviewOf(null); }}
          />
          <button type="button" className={ghost} onClick={() => void choose()} disabled={busy}>{t('Chọn thư mục…')}</button>
        </div>
        <input
          className="rounded-md border border-white/15 bg-black/20 px-2 py-1.5 font-mono text-xs"
          placeholder={t('Thư mục đích trong kho (để trống: imported/<tên thư mục nguồn>)')}
          value={into}
          onChange={(e) => { setInto(e.target.value); setReport(null); setPreviewOf(null); }}
        />
        <div className="flex gap-2">
          <button type="button" className={ghost} onClick={() => void run(false)} disabled={busy || !folder.trim()}>
            {busy ? t('Đang chạy…') : t('Xem trước')}
          </button>
          <button type="button" className={primary} onClick={() => void run(true)} disabled={busy || previewOf !== key || !report || report.counts.copy === 0}>
            {t('Nhập')} {previewOf === key && report ? t('{n} tệp', { n: report.counts.copy }) : ''}
          </button>
        </div>
      </section>
      {error && <p className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">{error}</p>}
      {report && (
        <section className={card}>
          <h2 className="mb-2 text-sm font-semibold text-slate-100">
            {report.apply ? t('Đã chép') : t('Xem trước, chưa ghi gì')}: {t('{n} tệp vào', { n: report.counts.copy })} <span className="font-mono">{report.into}/</span>
          </h2>
          <p className="mb-2 text-[11px] text-slate-400">
            {t('{already} tệp đã có sẵn đúng nội dung đó, {skipped} tệp bị loại.', { already: report.counts.already, skipped: report.counts.skipped })}
          </p>
          <ul className="flex flex-col gap-1 font-mono text-[12px] text-slate-300">
            {report.files.map((f) => (
              <li key={f.path}>
                {f.status === 'copy' && <span className="text-emerald-300/90">{f.path} → {f.target}</span>}
                {f.status === 'already' && <span className="text-slate-500">{t('{path} đã có ({target})', { path: f.path, target: f.target ?? '' })}</span>}
                {f.status === 'skip' && <span className="text-amber-300/90">{t('{path} bị loại: {reason}', { path: f.path, reason: f.reason ?? '' })}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
