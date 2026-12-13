// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 5, threshold T9); living-docs-exempt — new views of the engine app, described in the plan and the ADR
import { useCallback, useEffect, useState } from 'react';
import { t } from '../lib/i18n/core.ts';
import { callApi } from '../lib/api';

const box = 'flex h-full flex-col gap-4 overflow-auto p-6 text-sm text-slate-200';
const primary = 'rounded-md border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-sm font-medium text-sky-300 hover:bg-sky-500/25 disabled:opacity-50';
const ghost = 'rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50';

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---------------------------------------------------------------- New note

/** The text goes to `mg memory capture`: the engine's own check refuses a key or a token, and then nothing is written. */
export function NewNoteView() {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setSaved(null);
    setError(null);
    try {
      const out = await callApi<{ path?: string }>('/api/notes', { method: 'POST', body: { text } });
      setSaved(out.path ?? t('đã lưu'));
      setText('');
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={box}>
      <h2 className="text-base font-semibold">{t('Ghi chú mới')}</h2>
      <p className="text-xs text-slate-500">{t('Ghi chú được lưu thành một tệp trong thư mục ghi chú của bạn. Nội dung giống khóa hoặc mật khẩu sẽ bị từ chối.')}</p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={10}
        placeholder={t('Viết điều bạn muốn nhớ...')}
        className="w-full max-w-2xl rounded border border-white/10 bg-black/30 p-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-sky-500/50 focus:outline-none"
      />
      <div className="flex items-center gap-3">
        <button type="button" disabled={saving || text.trim() === ''} onClick={() => void save()} className={primary}>
          {t('Lưu ghi chú')}
        </button>
        {saved && <span className="text-xs text-emerald-400">{t('Đã lưu: {path}', { path: saved })}</span>}
      </div>
      {error && <p role="alert" className="max-w-2xl rounded border border-red-500/30 bg-red-500/10 p-3 text-red-300">{t('Không lưu: {error}', { error })}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- Connect an agent

interface Host {
  id: string;
  checked: boolean;
  /** `mg memory connect <host> --apply` exists for this host (only Claude Code today). */
  can_apply: boolean;
  name: string;
}

export function ConnectView() {
  const [hosts, setHosts] = useState<Host[] | null>(null);
  const [host, setHost] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(false);
  const [applied, setApplied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    callApi<{ hosts: Host[] }>('/api/connect')
      .then((out) => setHosts(out.hosts))
      .catch((e) => setError(message(e)));
  }, []);

  const pick = async (id: string) => {
    setHost(id);
    setAsking(false);
    setApplied(null);
    setError(null);
    try {
      setText((await callApi<{ text: string }>(`/api/connect/${id}`)).text);
    } catch (e) {
      setText('');
      setError(message(e));
    }
  };

  const apply = async () => {
    if (!host) return;
    setError(null);
    try {
      const out = await callApi<{ text: string }>(`/api/connect/${host}`, { method: 'POST', body: { confirm: true } });
      setApplied(out.text);
      setAsking(false);
    } catch (e) {
      setError(message(e));
    }
  };

  const chosen = hosts?.find((h) => h.id === host);

  return (
    <div className={box}>
      <h2 className="text-base font-semibold">{t('Nối với trợ lý (agent)')}</h2>
      <p className="max-w-2xl text-xs text-slate-500">{t('Trợ lý khởi động máy chủ bộ nhớ của MemoryGrid cho mỗi phiên làm việc: không mở cổng, không cần mã truy cập. Chọn trợ lý bạn dùng để xem lệnh nối.')}</p>
      <div className="flex flex-wrap gap-2">
        {hosts?.map((h) => (
          <button key={h.id} type="button" onClick={() => void pick(h.id)} className={`${ghost} ${host === h.id ? 'border-sky-500/50 bg-sky-500/10 text-sky-300' : ''}`} title={h.checked ? t('lệnh đã đối chiếu với tài liệu của trợ lý') : t('chưa đối chiếu với tài liệu của trợ lý')}>
            {h.name}{h.checked ? '' : ` ${t('(chưa kiểm)')}`}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="max-w-2xl rounded border border-red-500/30 bg-red-500/10 p-3 text-red-300">{error}</p>}
      {host && text && (
        <div className="max-w-3xl">
          <pre className="whitespace-pre-wrap break-words rounded border border-white/10 bg-black/30 p-3 text-xs text-slate-200">{text}</pre>
          {!asking && !applied && chosen?.can_apply && (
            <button type="button" onClick={() => setAsking(true)} className={`${primary} mt-3`}>
              {t('Áp dụng cho {name}...', { name: chosen?.name ?? host })}
            </button>
          )}
          {!chosen?.can_apply && <p className="mt-3 text-xs text-slate-500">{t('Ứng dụng không tự chạy được lệnh này cho {name}: sao chép lệnh ở trên rồi dán vào đó.', { name: chosen?.name ?? host })}</p>}
          {asking && (
            <div className="mt-3 rounded border border-amber-500/30 bg-amber-500/10 p-3">
              <p className="text-sm text-amber-200">{t('Việc này chạy lệnh trên và thay đổi cấu hình của {name}. Bạn chắc chứ?', { name: chosen?.name ?? host })}</p>
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={() => void apply()} className={primary}>{t('Có, áp dụng')}</button>
                <button type="button" onClick={() => setAsking(false)} className={ghost}>{t('Hủy')}</button>
              </div>
            </div>
          )}
          {applied && <pre className="mt-3 whitespace-pre-wrap break-words rounded border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">{applied}</pre>}
        </div>
      )}
      {(host === 'claude-code' || host === 'omp') && <HookPanel host={host} kind="recall" name={chosen?.name ?? host} />}
      {(host === 'claude-code' || host === 'omp') && <HookPanel host={host} kind="usage" name={chosen?.name ?? host} />}
    </div>
  );
}

// ---------------------------------------------------------------- hooks: recall and skill usage

interface HookResult {
  host: string;
  installed: boolean;
  changed: boolean;
  applied: boolean;
  file: string;
  exists: boolean;
  backup: string | null;
  diff: string[];
  notes: string[];
}

interface HookShown {
  status: HookResult;
  next: 'add' | 'remove';
  preview: HookResult;
}

type HookKind = 'recall' | 'usage';

/** What each hook says to the person: the title, what it does and what it records, and the line shown after a click. */
const HOOK_TEXT: Record<HookKind, { title: string; about: string; on: string; off: string }> = {
  recall: {
    title: t('Hook gợi nhớ'),
    about:
      t('Trước mỗi câu bạn gõ, hook tìm trong kho ghi chú của bạn. Nếu có ghi chú dùng đúng những từ khóa của câu hỏi, trợ lý được nhắc đường dẫn và một đoạn trích ngắn của ghi chú đó. Không khớp thì hook im lặng. Hook không bao giờ chặn hay làm chậm câu hỏi của bạn: lỗi hoặc quá 2 giây thì bỏ qua.'),
    on: t('Đã bật hook gợi nhớ'),
    off: t('Đã tắt hook gợi nhớ'),
  },
  usage: {
    title: t('Ghi nhật ký dùng kỹ năng'),
    about:
      t('Mỗi lần trợ lý dùng một kỹ năng, hook ghi một dòng vào ~/.config/memorygrid/skill-usage.jsonl: tên kỹ năng, thành công hay lỗi, giờ, trợ lý nào báo. Không ghi câu bạn gõ, nội dung kỹ năng, đối số hay câu trả lời (lỗi chỉ giữ 200 ký tự đầu). Thẻ Kỹ năng đọc nhật ký này để hiện số lượt gọi, tỷ lệ thành công và lần dùng cuối. Hook không in gì và không bao giờ chặn trợ lý.'),
    on: t('Đã bật ghi nhật ký dùng kỹ năng'),
    off: t('Đã tắt ghi nhật ký dùng kỹ năng'),
  },
};

/** One hook of one agent host: what it does, whether it is on, the exact lines the next click would change, and the click that needs a yes. */
function HookPanel({ host, kind, name }: { host: string; kind: HookKind; name: string }) {
  const [shown, setShown] = useState<HookShown | null>(null);
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setShown(await callApi<HookShown>(`/api/hook/${host}?kind=${kind}`));
    } catch (e) {
      setShown(null);
      setError(message(e));
    }
  }, [host, kind]);

  useEffect(() => {
    setAsking(false);
    setDone(null);
    void load();
  }, [load]);

  const apply = async () => {
    if (!shown) return;
    setError(null);
    try {
      const out = await callApi<HookResult>(`/api/hook/${host}`, { method: 'POST', body: { action: shown.next, kind, confirm: true } });
      const words = HOOK_TEXT[kind];
      setDone(shown.next === 'add' ? `${t('{what} cho {name}. Bắt đầu một phiên mới của {name} để hook có tác dụng.', { what: words.on, name })}${out.backup ? ` ${t('Bản sao tệp cũ: {backup}', { backup: out.backup })}` : ''}` : t('{what} của {name}; tệp cấu hình trở lại như trước khi bật.', { what: words.off, name }));
      setAsking(false);
      await load();
    } catch (e) {
      setError(message(e));
    }
  };

  const on = shown?.status.installed === true;
  const p = shown?.preview;
  return (
    <section className="max-w-3xl rounded border border-white/10 bg-white/[0.03] p-4">
      <h3 className="text-sm font-semibold text-slate-100">{t('{title} cho {name}', { title: HOOK_TEXT[kind].title, name })}</h3>
      <p className="mt-1 text-xs text-slate-400">{HOOK_TEXT[kind].about}</p>
      {shown && <p className="mt-2 text-xs">{t('Trạng thái:')} {on ? <span className="text-emerald-300">{t('đang bật')}</span> : <span className="text-slate-400">{t('đang tắt')}</span>}</p>}
      {error && <p role="alert" className="mt-2 rounded border border-red-500/30 bg-red-500/10 p-2 text-xs text-red-300">{error}</p>}
      {shown && !asking && (
        <button type="button" onClick={() => setAsking(true)} className={`${on ? ghost : primary} mt-3`}>
          {on ? t('Tắt hook…') : t('Bật hook…')}
        </button>
      )}
      {shown && asking && p && (
        <div className="mt-3 rounded border border-amber-500/30 bg-amber-500/10 p-3">
          <p className="text-sm text-amber-200">
            {on ? t('Việc này sửa tệp cấu hình của {name}.', { name }) : t('Việc này thêm một mục vào tệp cấu hình của {name}.', { name })} {!on && p.backup ? t('Một bản sao tệp hiện tại được giữ trước.') : ''} {on ? t('Tắt hook trả tệp về đúng như trước khi bật nếu bạn chưa sửa nó.') : ''}
          </p>
          <p className="mt-2 break-all font-mono text-[11px] text-slate-300">{p.file}{p.exists ? '' : ` ${t('(sẽ được tạo)')}`}</p>
          {!on && p.backup && <p className="break-all font-mono text-[11px] text-slate-400">{t('bản sao: {backup}', { backup: p.backup })}</p>}
          <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded border border-white/10 bg-black/30 p-2 text-[11px] text-slate-200">{p.diff.join('\n')}</pre>
          {p.notes.map((n) => (
            <p key={n} className="mt-1 text-[11px] text-slate-400">{n}</p>
          ))}
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => void apply()} className={primary}>{on ? t('Có, tắt hook') : t('Có, bật hook')}</button>
            <button type="button" onClick={() => setAsking(false)} className={ghost}>{t('Hủy')}</button>
          </div>
        </div>
      )}
      {done && <p className="mt-3 rounded border border-emerald-500/30 bg-emerald-500/10 p-2 text-xs text-emerald-200">{done}</p>}
    </section>
  );
}
