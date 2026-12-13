// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 5, threshold T8); living-docs-exempt — new view of the engine app, described in the plan and the ADR
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../lib/api';
import { SampleSection } from './SampleSection';
import { t, getLang } from '../lib/i18n/core.ts';

// The shape of `GET /api/setup`. The server decides the state; this screen only shows it and asks for the next step.
interface Setup {
  state: 'needs_vault' | 'needs_ollama' | 'ready';
  vault: { configured: boolean; file: string | null; vaults: Array<{ name: string; path: string; files: number }> };
  ollama: { url: string; running: boolean; model: string; has_model: boolean };
  pull: { state: 'idle' | 'running' | 'done' | 'failed'; completed?: number; total?: number; message?: string };
  default_folder: string | null;
}

function megabytes(n: number | undefined): string {
  return n ? `${Math.round(n / 1048576)} MB` : '0 MB';
}

export function SetupView({ onReady }: { onReady: () => void }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [typed, setTyped] = useState('');
  const ready = useRef(onReady);
  ready.current = onReady;

  const load = useCallback(async () => {
    try {
      const next = await callApi<Setup>('/api/setup');
      setSetup(next);
      if (next.state === 'ready') ready.current();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [load]);

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const useFolder = (path: string, create: boolean) => act(async () => { await callApi('/api/setup/vault', { method: 'POST', body: { path, create, lang: getLang() } }); });
  // The folder dialog is the person's, and it may stay open for minutes: it must not lock the rest of the screen (a typed path, a new folder).
  const chooseFolder = async () => {
    setPicking(true);
    setError(null);
    try {
      const picked = await callApi<{ path?: string; cancelled?: boolean }>(`/api/setup/choose-folder?lang=${getLang()}`, { method: 'POST' });
      if (picked.path) await useFolder(picked.path, false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPicking(false);
    }
  };
  const createFolder = () => act(async () => { await callApi('/api/setup/vault', { method: 'POST', body: { create: true, lang: getLang() } }); });
  const pullModel = () => act(async () => { await callApi('/api/setup/pull', { method: 'POST' }); });

  const step = setup?.state === 'needs_ollama' ? 2 : 1;
  const pull = setup?.pull;

  return (
    <div className="flex h-screen w-screen items-center justify-center overflow-auto bg-[#020617] p-6 text-slate-200">
      <div className="w-full max-w-xl rounded-xl border border-white/10 bg-white/[0.03] p-8">
        <h1 className="text-lg font-semibold text-slate-100">{t('Chào mừng đến với MemoryGrid Engine')}</h1>
        <p className="mt-1 text-sm text-slate-400">{t('Hai bước để có bộ nhớ cho trợ lý của bạn. Bước {step} trên 2.', { step })}</p>

        {error && <p role="alert" className="mt-4 rounded border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</p>}

        {!setup && !error && <p className="mt-6 text-sm text-slate-400">{t('Đang kiểm tra...')}</p>}

        {setup?.state === 'needs_vault' && (
          <section className="mt-6">
            <h2 className="text-sm font-semibold text-slate-100">{t('1. Thư mục ghi chú')}</h2>
            <p className="mt-1 text-sm text-slate-400">{t('Chọn thư mục ghi chú Markdown bạn đã có, hoặc tạo một thư mục mới. MemoryGrid chỉ đọc và thêm tệp trong thư mục đó.')}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button type="button" disabled={busy} onClick={() => void chooseFolder()} className="rounded-md border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-sm font-medium text-sky-300 hover:bg-sky-500/25 disabled:opacity-50">
                {t('Chọn thư mục ghi chú của tôi')}
              </button>
              <button type="button" disabled={busy} onClick={() => void createFolder()} className="rounded-md border border-white/15 bg-white/5 px-4 py-2 text-sm text-slate-200 hover:bg-white/10 disabled:opacity-50">
                {t('Tạo thư mục mới')}
              </button>
            </div>
            {picking && <p role="status" className="mt-3 rounded border border-sky-500/30 bg-sky-500/10 p-2 text-xs text-sky-200">{t('Đang đợi bạn chọn thư mục trong hộp thoại của macOS. Hộp thoại có thể nằm sau cửa sổ này: tìm nó trong Dock hoặc bấm ⌘Tab. Bạn vẫn có thể tạo thư mục mới hoặc gõ đường dẫn ở dưới.')}</p>}
            {setup.default_folder && <p className="mt-2 text-xs text-slate-500">{t('Thư mục mới sẽ nằm ở {folder}, kèm một ghi chú mẫu.', { folder: setup.default_folder })}</p>}
            <div className="mt-4 flex gap-2">
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={t('hoặc gõ đường dẫn đầy đủ, ví dụ /Users/ban/Notes')}
                className="flex-1 rounded border border-white/10 bg-black/30 px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-sky-500/50 focus:outline-none"
              />
              <button type="button" disabled={busy || typed.trim() === ''} onClick={() => void useFolder(typed.trim(), false)} className="rounded border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-40">
                {t('Dùng thư mục này')}
              </button>
            </div>
            <div className="mt-6"><SampleSection onChanged={() => void load()} /></div>
          </section>
        )}

        {setup?.state === 'needs_ollama' && (
          <section className="mt-6">
            <h2 className="text-sm font-semibold text-slate-100">{t('2. Ollama và mô hình tìm theo nghĩa')}</h2>
            {setup.vault.vaults[0] && <p className="mt-1 text-xs text-slate-500">{t('Thư mục ghi chú: {path} ({files} tệp)', { path: setup.vault.vaults[0].path, files: setup.vault.vaults[0].files })}</p>}
            <p className="mt-2 text-sm text-slate-400">{t('MemoryGrid tìm ghi chú theo nghĩa, không chỉ theo từ. Việc này cần Ollama và mô hình')} <code className="rounded bg-white/10 px-1">{setup.ollama.model}</code>{'.'} {t('Ứng dụng không tự cài Ollama.')}</p>
            <ul className="mt-2 list-disc pl-5 text-xs text-slate-500">
              <li>{t('Mô hình: khoảng 1,2 GB ổ đĩa, tải một lần.')}</li>
              <li>{t('Khi đang tìm: khoảng 600 MB RAM; lúc rảnh: vài chục MB.')}</li>
              <li>{t('Ollama chạy như một dịch vụ nền trên máy ({url}).', { url: setup.ollama.url })}</li>
            </ul>

            {!setup.ollama.running && (
              <div className="mt-4 rounded border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
                {t('Ollama chưa chạy. Cài và mở nó từ')} <span className="font-mono">ollama.com/download</span>{','} {t('rồi quay lại đây: màn này tự kiểm tra mỗi 2 giây.')}
              </div>
            )}

            {setup.ollama.running && !setup.ollama.has_model && pull?.state !== 'running' && (
              <div className="mt-4">
                <button type="button" disabled={busy} onClick={() => void pullModel()} className="rounded-md border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-sm font-medium text-sky-300 hover:bg-sky-500/25 disabled:opacity-50">
                  {t('Tải mô hình {model} (khoảng 1,2 GB)', { model: setup.ollama.model })}
                </button>
                {pull?.state === 'failed' && <p role="alert" className="mt-2 text-sm text-red-300">{t('Tải không xong: {message}', { message: pull.message ?? '' })}</p>}
              </div>
            )}

            {pull?.state === 'running' && (
              <div className="mt-4">
                <div className="h-2 w-full overflow-hidden rounded bg-white/10">
                  <div className="h-full bg-sky-500 transition-all" style={{ width: pull.total ? `${Math.min(100, Math.round(((pull.completed ?? 0) / pull.total) * 100))}%` : '5%' }} />
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  {t('{what}: {done} trên {total}', { what: pull.message || t('đang tải'), done: megabytes(pull.completed), total: megabytes(pull.total) })}
                </p>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
