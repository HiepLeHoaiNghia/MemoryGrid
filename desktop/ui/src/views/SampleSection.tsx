// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 19, threshold T34); living-docs-exempt — new view of the engine app, described in the plan
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../lib/api';
import { t } from '../lib/i18n/core.ts';

interface SampleState {
  into: string;
  exists: boolean;
  used: boolean;
  file: string;
}

const button = 'rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50';

/** The sample vault (`mg memory sample`): a made-up bakery with the things every tab looks for. Turning it on adds one entry to the vaults file; turning it off removes
 *  exactly that entry. The server decides everything; this block only shows the state and asks. */
export function SampleSection({ onChanged }: { onChanged: () => void }) {
  const [state, setState] = useState<SampleState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setState(await callApi<SampleState>('/api/sample'));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (action: 'use' | 'drop') => {
    setBusy(true);
    setError(null);
    try {
      await callApi('/api/sample', { method: 'POST', body: { action } });
      await load();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-lg border border-white/10 bg-white/[0.03] p-4 text-xs text-slate-300">
      <h3 className="text-sm font-semibold text-slate-100">{t('Xem thử với kho mẫu')}</h3>
      <p className="mt-1 text-slate-400">
        {t('Một tiệm bánh hư cấu với hơn 40 ghi chú, có sẵn những thứ mà các tab tìm: link hỏng, ghi chú trùng, ghi chú cũ, ghi chú nói khác nhau về số, sự thật có ngày, kỹ năng đã học và ba ghi chú mới viết hôm nay. Tab Nhập ghi chú có thư mục thử ở cạnh.')}
      </p>
      {state && (
        <p className="mt-2 text-slate-500">
          {state.used
            ? t('Đang bật. Kho mẫu là một mục tên "sample" trong {file}. Bấm Bỏ để xóa đúng mục đó; thư mục {into} vẫn còn.', { file: state.file, into: state.into })
            : t('Chưa bật. Bật sẽ ghi các ghi chú mẫu vào {into} và thêm một mục tên "sample" vào {file}; ghi chú của bạn không bị đổi.', { into: state.into, file: state.file })}
        </p>
      )}
      {error && <p role="alert" className="mt-2 rounded border border-red-500/30 bg-red-500/10 p-2 text-red-300">{error}</p>}
      <div className="mt-3 flex gap-2">
        {state && !state.used && <button type="button" disabled={busy} onClick={() => void act('use')} className={button}>{t('Bật kho mẫu')}</button>}
        {state?.used && <button type="button" disabled={busy} onClick={() => void act('drop')} className={button}>{t('Bỏ kho mẫu')}</button>}
      </div>
    </section>
  );
}
