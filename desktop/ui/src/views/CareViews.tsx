// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18, thresholds T26, T27 and T29); living-docs-exempt — new views of the engine app, described in the plan
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../lib/api';
import { t } from '../lib/i18n/core.ts';

const ghost = 'rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50';
const primary = 'rounded-md border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50';
const card = 'rounded-lg border border-white/10 bg-white/[0.03] p-4';
const errorBox = 'rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300';

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

interface FactConflict {
  subject: string;
  predicate: string;
  values: { object: string; valid_from: string | null; valid_to: string | null }[];
}

interface NotePair {
  a: string;
  b: string;
  a_only: string[];
  b_only: string[];
  a_line: string;
  b_line: string;
}

interface Conflicts {
  facts: FactConflict[];
  notes: { enough: boolean; compared: number; min_notes?: number; total: number; pairs: NotePair[] };
}

/** Where facts or notes may disagree (`mg memory conflicts`): a difference in values or numbers, never a verdict. Read only. */
export function ConflictsSection() {
  const [result, setResult] = useState<Conflicts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await callApi<Conflicts>('/api/conflicts'));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="flex flex-col gap-3 border-t border-white/10 pt-4">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-slate-100">{t('Chỗ có thể nói khác nhau')}</h2>
          <p className="text-[11px] text-slate-400">
            {t('Sự thật có hai giá trị cùng lúc, và các ghi chú nói gần như cùng một việc nhưng khác số. Đây là chỗ khác biệt để bạn xem, không phải kết luận rằng chúng mâu thuẫn. Chỉ đọc.')}
          </p>
        </div>
        <button type="button" className={ghost} onClick={() => void load()} disabled={busy}>{busy ? t('Đang tìm…') : t('Tìm lại')}</button>
      </header>
      {error && <p className={errorBox}>{error}</p>}
      {result && result.facts.length === 0 && <p className={`${card} text-xs text-emerald-300/80`}>{t('Không có sự thật nào có hai giá trị cùng lúc.')}</p>}
      {result?.facts.map((f) => (
        <div key={`${f.subject}|${f.predicate}`} className={card}>
          <p className="text-sm font-semibold text-slate-100">{f.subject} · {f.predicate}</p>
          <p className="text-[11px] text-slate-400">{f.values.map((v) => t('{object} ({from} đến {to})', { object: v.object, from: v.valid_from ?? '…', to: v.valid_to ?? t('nay') })).join('  ≠  ')}</p>
          <p className="text-[11px] text-slate-500">{t('Không sao nếu quan hệ này có thể có nhiều giá trị; nếu không thì một giá trị đã cũ.')}</p>
        </div>
      ))}
      {result && !result.notes.enough && <p className={`${card} text-xs text-amber-300/90`}>{t('Mới có {compared} ghi chú đủ dài để so; cần ít nhất {min} thì mới biết ghi chú nào nói cùng một việc.', { compared: result.notes.compared, min: result.notes.min_notes ?? '' })}</p>}
      {result?.notes.enough && result.notes.total === 0 && <p className={`${card} text-xs text-emerald-300/80`}>{t('Không có cặp ghi chú nói gần như cùng một việc mà khác số.')}</p>}
      {result?.notes.enough && result.notes.total > 0 && (
        <p className="text-[11px] text-slate-400">{t('{total} cặp ghi chú nói gần như cùng một việc mà khác số; đang hiện {shown} cặp khác ít số nhất.', { total: result.notes.total, shown: result.notes.pairs.length })}</p>
      )}
      {result?.notes.pairs.map((p) => (
        <div key={`${p.a}|${p.b}`} className={card}>
          <p className="font-mono text-[12px] text-slate-200">{p.a} <span className="text-amber-300/90">[{p.a_only.join(', ')}]</span></p>
          <p className="mb-1 text-[11px] text-slate-500">{p.a_line}</p>
          <p className="font-mono text-[12px] text-slate-200">{p.b} <span className="text-amber-300/90">[{p.b_only.join(', ')}]</span></p>
          <p className="text-[11px] text-slate-500">{p.b_line}</p>
        </div>
      ))}
    </section>
  );
}

interface LessonPlan {
  plan: { theme: string; notes: string[]; user: string };
  target: { host: string; model: string; local: boolean };
}

interface Proposal {
  proposal: { domain: string; lesson: string; condition: string; source: string; verify: string; notes: string[] };
}

/** A lesson proposed by the person's own model from one topic: first the exact text that would be sent, then one request, then the choice to save. Nothing is sent or saved before a click. */
export function LessonPanel({ rank }: { rank: number }) {
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<'ollama' | 'openai'>('ollama');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [plan, setPlan] = useState<LessonPlan | null>(null);
  const [proposal, setProposal] = useState<Proposal['proposal'] | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ask = async (mode: 'plan' | 'yes') => {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const body = { topic: rank, provider, model, base_url: baseUrl || undefined, plan: mode === 'plan', yes: mode === 'yes' };
      if (mode === 'plan') {
        setPlan(await callApi<LessonPlan>('/api/lesson', { method: 'POST', body }));
        setProposal(null);
      } else {
        setProposal((await callApi<Proposal>('/api/lesson', { method: 'POST', body })).proposal);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!proposal) return;
    setBusy(true);
    setError(null);
    try {
      const r = await callApi<{ message: string }>('/api/lesson/save', { method: 'POST', body: { domain: proposal.domain, text: proposal.lesson, condition: proposal.condition, source: proposal.source, verify: proposal.verify } });
      setSaved(r.message);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  if (!open) return <button type="button" className={`${ghost} mt-2`} onClick={() => setOpen(true)}>{t('Nhờ mô hình của bạn đề xuất bài học…')}</button>;
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-md border border-white/10 bg-black/20 p-3 text-xs">
      <p className="text-[11px] text-slate-400">{t('Mô hình của chính bạn viết MỘT bài học từ chủ đề này. Bạn xem đúng văn bản sẽ gửi trước; chưa gửi và chưa lưu gì khi bạn chưa bấm.')}</p>
      <div className="flex flex-wrap gap-2">
        <select className="rounded-md border border-white/15 bg-black/30 px-2 py-1" value={provider} onChange={(e) => { setProvider(e.target.value as 'ollama' | 'openai'); setPlan(null); setProposal(null); }}>
          <option value="ollama">{t('Ollama trên máy này (không cần khóa)')}</option>
          <option value="openai">{t('API kiểu OpenAI (cần khóa đã lưu ở tab Kỹ năng)')}</option>
        </select>
        <input className="min-w-0 flex-1 rounded-md border border-white/15 bg-black/30 px-2 py-1 font-mono" placeholder={t('Tên mô hình, ví dụ qwen2.5:0.5b')} value={model} onChange={(e) => { setModel(e.target.value); setPlan(null); setProposal(null); }} />
      </div>
      {provider === 'openai' && <input className="rounded-md border border-white/15 bg-black/30 px-2 py-1 font-mono" placeholder={t('Địa chỉ (để trống: api.openai.com)')} value={baseUrl} onChange={(e) => { setBaseUrl(e.target.value); setPlan(null); setProposal(null); }} />}
      <div className="flex gap-2">
        <button type="button" className={ghost} onClick={() => void ask('plan')} disabled={busy || !model.trim()}>{t('Xem văn bản sẽ gửi')}</button>
        <button type="button" className={primary} onClick={() => void ask('yes')} disabled={busy || !plan}>{t('Gửi MỘT yêu cầu và nhận đề xuất')}</button>
        <button type="button" className={ghost} onClick={() => setOpen(false)}>{t('Đóng')}</button>
      </div>
      {error && <p className={errorBox}>{error}</p>}
      {plan && (
        <div>
          <p className="text-[11px] text-amber-300/90">
            {t('Sẽ gửi tới {host}, mô hình {model}.', { host: plan.target.host, model: plan.target.model })} {plan.target.local ? t('Đó là máy này.') : t('Đó là máy khác: nó nhận đoạn trích ghi chú của bạn dưới đây.')}
          </p>
          <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap rounded bg-black/30 p-2 font-mono text-[11px] text-slate-300">{plan.plan.user}</pre>
        </div>
      )}
      {proposal && (
        <div className="rounded-md border border-emerald-400/30 bg-emerald-500/10 p-3">
          <p className="text-sm text-slate-100">{proposal.lesson}</p>
          <p className="text-[11px] text-slate-300">{t('Khi nào: {condition}', { condition: proposal.condition })}</p>
          <p className="text-[11px] text-slate-500">{t('Từ: {notes}', { notes: proposal.notes.join(', ') })}</p>
          <p className="mt-1 text-[11px] text-slate-400">{t('Đây chỉ là đề xuất của mô hình, có thể sai. Kiểm các ghi chú nguồn trước khi lưu.')}</p>
          <button type="button" className={`${primary} mt-2`} onClick={() => void save()} disabled={busy || saved !== null}>{t('Lưu bài học')}</button>
          {saved && <p className="mt-1 text-[11px] text-emerald-300/90">{saved}</p>}
        </div>
      )}
    </div>
  );
}
