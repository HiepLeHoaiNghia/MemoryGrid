// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 11, threshold T15); living-docs-exempt — new view of the engine app, described in the plan
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../lib/api';
import { t, tn } from '../lib/i18n/core.ts';

const ghost = 'rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50';
const primary = 'rounded-md border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-sm font-medium text-sky-300 hover:bg-sky-500/25 disabled:opacity-50';
const input = 'w-full rounded-md border border-white/15 bg-black/30 px-2 py-1.5 text-xs text-slate-100 placeholder:text-slate-600';
const card = 'rounded-lg border border-white/10 bg-white/[0.03] p-4';

interface Counts {
  passed: number;
  total: number;
  errors: number;
  skipped: number;
}

interface Report {
  file: string;
  skill: string;
  date: string;
  provider: { kind: string; model: string; host: string; program?: string };
  cases: number;
  totals: { with: Counts; without: Counts };
  aborted?: string;
}

interface Provider {
  label: string;
  needs_key: boolean;
  default_base: string | null;
  suggestions?: Array<{ name: string; command: string }>;
  key?: { stored: boolean; source: string | null };
}

interface Info {
  providers: Record<string, Provider>;
  reports: Report[];
}

export interface EvalSkill {
  name: string;
  cases: { total: number; negative: number } | null;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The words of a command as `mg skill eval` will take them: quotes and backslashes like a shell, but no shell, so `;`, `&&`, `|`, `$()` and `>` are ordinary characters of a word. The same rules as `splitCommand` of the engine; the engine splits again when it runs. */
function splitCommand(text: string): string[] | string {
  const words: string[] = [];
  let word = '';
  let inWord = false;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else word += c;
    } else if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === '\\' && (text[i + 1] === '"' || text[i + 1] === '\\')) word += text[++i];
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      inWord = true;
    } else if (c === '\\') {
      if (i + 1 >= text.length) return t('lệnh kết thúc bằng dấu \\');
      word += text[++i];
      inWord = true;
    } else if (/\s/.test(c)) {
      if (inWord) words.push(word);
      word = '';
      inWord = false;
    } else {
      word += c;
      inWord = true;
    }
  }
  if (quote) return t('có dấu nháy {quote} chưa đóng', { quote });
  if (inWord) words.push(word);
  return words.length === 0 ? t('lệnh đang trống') : words;
}

/** Measure a shipped skill with the person's own model: pick the provider, see how many requests it will send, agree, run, read the table. */
export function SkillEvalPanel({ skills }: { skills: EvalSkill[] }) {
  const measurable = skills.filter((s) => s.cases);
  const [info, setInfo] = useState<Info | null>(null);
  const [skill, setSkill] = useState('');
  const [provider, setProvider] = useState('ollama');
  const [model, setModel] = useState('');
  const [base, setBase] = useState('');
  const [command, setCommand] = useState('');
  const [keyText, setKeyText] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setInfo(await callApi<Info>('/api/skill-eval'));
    } catch (e) {
      setError(message(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!skill && measurable.length > 0) setSkill(measurable[0].name);
  }, [measurable, skill]);

  const chosen = measurable.find((s) => s.name === skill);
  const calls = chosen?.cases ? chosen.cases.total * 2 : 0;
  const prov = info?.providers[provider];
  const isCli = provider === 'cli';
  const words = isCli ? splitCommand(command) : null;
  const address = base.trim() || prov?.default_base || '';
  const host = (() => {
    try {
      return new URL(address).host;
    } catch {
      return address;
    }
  })();
  const keyReady = !prov?.needs_key || prov.key?.stored === true;
  const canRun = Boolean(chosen && (isCli ? Array.isArray(words) : model.trim()) && agreed && keyReady && !running && calls > 0);

  const saveKey = async (remove: boolean) => {
    setError(null);
    setNotice(null);
    try {
      await callApi('/api/skill-eval/key', { method: 'POST', body: { provider, key: remove ? null : keyText } });
      setKeyText('');
      setNotice(remove ? t('Đã xóa khóa khỏi Keychain.') : t('Đã lưu khóa vào Keychain của macOS. Khóa không được ghi vào tệp nào.'));
      await load();
    } catch (e) {
      setKeyText('');
      setError(message(e));
    }
  };

  const run = async () => {
    setRunning(true);
    setError(null);
    setNotice(null);
    try {
      await callApi('/api/skill-eval/run', { method: 'POST', body: { skill, provider, model: model.trim(), base_url: isCli ? null : base.trim() || null, command: isCli ? command.trim() : null, expect_calls: calls } });
      setNotice(t('Đã chạy xong. Báo cáo nằm trong thư mục skill-evals của kho.'));
      setAgreed(false);
      await load();
    } catch (e) {
      setError(message(e));
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className={`${card} flex flex-col gap-3`}>
      <h2 className="text-sm font-semibold text-slate-100">{t('Đo một kỹ năng bằng mô hình của bạn')}</h2>
      <p className="text-[11px] text-slate-400">
        {t('Mỗi ca đo được hỏi hai lần: có kỹ năng và không có kỹ năng, cả hai lần mô hình đều thấy danh sách công cụ. Câu trả lời được chấm bằng quy tắc của ca đo. Nếu dùng khóa API, khóa chỉ nằm trong Keychain của macOS.')}
      </p>
      {measurable.length === 0 ? (
        <p className="text-xs text-slate-400">{t('Chưa có kỹ năng nào kèm ca đo để chạy.')}</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="text-[11px] text-slate-400">
            {t('Kỹ năng')}
            <select className={input} value={skill} onChange={(e) => { setSkill(e.target.value); setAgreed(false); }}>
              {measurable.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name} ({tn(s.cases?.total ?? 0, '{n} ca', '{n} case', '{n} cases')})
                </option>
              ))}
            </select>
          </label>
          <label className="text-[11px] text-slate-400">
            {t('Nơi chạy mô hình')}
            <select className={input} value={provider} onChange={(e) => { setProvider(e.target.value); setAgreed(false); }}>
              {Object.entries(info?.providers ?? { ollama: { label: t('Ollama trên máy này (không cần khóa)') } }).map(([k, p]) => (
                <option key={k} value={k}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-[11px] text-slate-400">
            {isCli ? t('Nhãn mô hình (không bắt buộc, chỉ để ghi vào báo cáo)') : t('Tên mô hình')}
            <input className={input} value={model} placeholder={isCli ? t('ví dụ: haiku') : provider === 'ollama' ? t('ví dụ: llama3.1:8b (một mô hình bạn đã pull)') : t('ví dụ: gpt-4o-mini')} onChange={(e) => { setModel(e.target.value); setAgreed(false); }} />
          </label>
          {isCli ? (
            <div className="md:col-span-2 flex flex-col gap-2">
              <label className="text-[11px] text-slate-400">
                {t('Lệnh (chương trình và các tùy chọn; câu hỏi được đưa vào đầu vào chuẩn, hoặc vào chỗ có {mark})', { mark: '{prompt}' })}
                <input className={`${input} font-mono`} value={command} placeholder={t('ví dụ: claude -p')} onChange={(e) => { setCommand(e.target.value); setAgreed(false); }} />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-slate-500">{t('Điền sẵn một lệnh để sửa:')}</span>
                {(prov?.suggestions ?? []).map((s) => (
                  <button key={s.name} type="button" className={ghost} onClick={() => { setCommand(s.command); setAgreed(false); }}>
                    {s.name}
                  </button>
                ))}
              </div>
              <div className="text-[11px] text-slate-400">
                {Array.isArray(words) ? (
                  <>{t('Sẽ chạy đúng chương trình ')}<b className="font-mono">{words[0]}</b>{tn(words.length - 1, ' với {n} đối số: ', ' with {n} argument: ', ' with {n} arguments: ')}<span className="font-mono text-slate-300">{JSON.stringify(words.slice(1))}</span>{t('. Không qua shell: dấu ; & | $ > trong lệnh chỉ là chữ.')}</>
                ) : (
                  <span className="text-amber-300">{words}</span>
                )}
              </div>
              <p className="text-[11px] text-slate-500">{t('Chương trình dùng đăng nhập và hạn mức của chính nó (gói Claude Code, Codex…): MemoryGrid không giữ khóa nào. Mỗi lượt gọi dùng một phần hạn mức đó. Cần đã đăng nhập sẵn trong terminal; nếu chưa, các lượt gọi sẽ báo lỗi và việc đo dừng sau ba lỗi liền nhau.')}</p>
            </div>
          ) : (
            <label className="text-[11px] text-slate-400">
              {t('Địa chỉ (để trống thì dùng mặc định)')}
              <input className={input} value={base} placeholder={prov?.default_base ?? ''} onChange={(e) => { setBase(e.target.value); setAgreed(false); }} />
            </label>
          )}
          {prov?.needs_key && (
            <div className="md:col-span-2 flex flex-col gap-2">
              <div className="text-[11px] text-slate-400">
                {t('Khóa API: ')}{prov.key?.stored ? <span className="text-emerald-300">{t('đã lưu ({source})', { source: prov.key.source === 'keychain' ? 'Keychain' : t('biến môi trường') })}</span> : <span className="text-amber-300">{t('chưa có')}</span>}
              </div>
              <div className="flex gap-2">
                <input type="password" autoComplete="off" spellCheck={false} className={input} value={keyText} placeholder={t('dán khóa vào đây, rồi bấm Lưu khóa')} onChange={(e) => setKeyText(e.target.value)} />
                <button type="button" className={ghost} disabled={!keyText.trim()} onClick={() => void saveKey(false)}>
                  {t('Lưu khóa')}
                </button>
                <button type="button" className={ghost} disabled={prov.key?.source !== 'keychain'} onClick={() => void saveKey(true)}>
                  {t('Xóa khóa')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {chosen && (
        <label className="flex items-start gap-2 text-xs text-slate-200">
          <input type="checkbox" className="mt-0.5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>
            {t('Tôi đồng ý gửi ')}<b>{calls}</b>{t(' lượt gọi (')}{tn(chosen.cases?.total ?? 0, '{n} ca', '{n} case', '{n} cases')}{t(' × 2) tới ')}<b>{isCli ? (Array.isArray(words) ? t('lệnh {cmd} trên máy này', { cmd: words[0] }) : '…') : host || '…'}</b>
            {model.trim() ? <>{t(', mô hình ')}<b>{model.trim()}</b></> : null}. {isCli ? t('Mỗi lượt gọi dùng hạn mức của gói bạn đã đăng nhập vào chương trình đó.') : t('Có thể tốn tiền nếu đó là một dịch vụ tính phí.')}
          </span>
        </label>
      )}
      <div className="flex items-center gap-3">
        <button type="button" className={primary} disabled={!canRun} onClick={() => void run()}>
          {running ? t('Đang chạy, có thể mất vài phút…') : t('Chạy ({n} lượt gọi)', { n: calls })}
        </button>
        {!keyReady && <span className="text-[11px] text-amber-300">{t('Cần lưu khóa trước.')}</span>}
      </div>
      {notice && <p className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">{notice}</p>}
      {error && <p className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">{error}</p>}
      <div>
        <h3 className="mb-1 text-xs font-semibold text-slate-200">{t('Kết quả đã chạy')}</h3>
        {(info?.reports.length ?? 0) === 0 ? (
          <p className="text-[11px] text-slate-500">{t('Chưa có kỹ năng nào được đo.')}</p>
        ) : (
          <table className="w-full text-left text-[11px]">
            <thead className="text-slate-500">
              <tr>
                <th className="py-1 pr-3 font-normal">{t('Kỹ năng')}</th>
                <th className="py-1 pr-3 font-normal">{t('Ngày')}</th>
                <th className="py-1 pr-3 font-normal">{t('Mô hình')}</th>
                <th className="py-1 pr-3 font-normal">{t('Ca')}</th>
                <th className="py-1 pr-3 font-normal">{t('Đạt, có kỹ năng')}</th>
                <th className="py-1 pr-3 font-normal">{t('Đạt, không có')}</th>
                <th className="py-1 font-normal">{t('Ghi chú')}</th>
              </tr>
            </thead>
            <tbody className="font-mono text-slate-300">
              {info?.reports.map((r) => (
                <tr key={r.file} className="border-t border-white/5">
                  <td className="py-1 pr-3">{r.skill}</td>
                  <td className="py-1 pr-3">{r.date.slice(0, 16).replace('T', ' ')}</td>
                  <td className="py-1 pr-3">{r.provider.kind} {r.provider.model || r.provider.program || ''}</td>
                  <td className="py-1 pr-3">{r.cases}</td>
                  <td className="py-1 pr-3">{r.totals.with.passed}/{r.totals.with.total}</td>
                  <td className="py-1 pr-3">{r.totals.without.passed}/{r.totals.without.total}</td>
                  <td className="py-1 text-amber-300">{r.aborted ? t('dừng giữa chừng') : r.totals.with.errors + r.totals.without.errors > 0 ? tn(r.totals.with.errors + r.totals.without.errors, '{n} lượt gọi lỗi', '{n} call failed', '{n} calls failed') : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-[11px] text-slate-500">{t('Mỗi con số là số ca đạt trong một lần hỏi (một câu trả lời cho mỗi ca và mỗi chế độ), không phải tỉ lệ đã đo nhiều lần.')}</p>
      </div>
    </section>
  );
}
