// plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b); plans/ms-261204-engine-app/plan.md (Phase 28: list on the left, detail on the right, a second tab for the codes); living-docs-exempt — the screen is described in the plan
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { RefreshCw, Plus, KeyRound, ListChecks, Tags } from 'lucide-react';
import { API_BASE } from '../lib/base';
import { t, tn, locale } from '../lib/i18n/core.ts';
import { Waiting } from '../components/ui/Loading'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 27, threshold T76)
import { checkCode, commonOwner, defaultCredentialVar, listRows, needsKey, newProjectCheck, newProjectFlag, sourceName, stepStates, suggestProject, toAdd, UNASSIGNED, type StepState } from '../lib/connections-view'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 28, threshold T77; Phase 29, thresholds T81 and T82; Phase 30, thresholds T86 and T87; Phase 31, thresholds T90 and T91; Phase 43, threshold T121; Phase 44, threshold T123)
import { DataScreen, type Column, type ScreenChip } from '../components/ui/data-screen'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91): the one table frame
import { Select } from '../components/ui/select'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91): the shared drop-down

// The app's own server (lib/base.ts: port 4050, or the one the build names). VITE_MG_API points the screen at another copy (a build under test next to the installed app); plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b).
const BASE: string = API_BASE;

interface KnownSetting { key: string; required: boolean; example: string }
interface KnownSource {
  name: string;
  label: string;
  roles: string[];
  exclusive: boolean;
  scopeNoun: string;
  scopeExample: string;
  settings: KnownSetting[];
}
interface Connection {
  name: string;
  source: string;
  enabled: boolean;
  credential_env: string | null;
  settings: Record<string, string>;
  last_check: { at: string; ok: boolean } | null;
  valid: boolean;
}
interface ScopeRow { source: string; scope: string; projects: string[]; exclusive: boolean; connections: string[] }
interface ConnectionsPayload {
  known: { sources: KnownSource[] };
  connections: { exists: boolean; connections: Connection[]; problems: string[] };
  scopes: { registry: { ok: boolean; error?: string | null; missing?: boolean }; projects: string[]; scopes: ScopeRow[] };
  keys: Record<string, boolean>;
  key_store_error?: string; // plan-exempt — plans/261124-source-adapters/plan.md: set when the OS key store could not be read, so "chưa lưu khoá" is not shown as if it were certain
}
interface CheckStep { step: string; ok: boolean; fix?: string }
interface CheckResult { ok: boolean; name: string; steps: CheckStep[] }
type Selection = { kind: 'source'; source: string } | { kind: 'connection'; name: string } | null;

/** Calls the local server; a refusal throws the server's own error text unchanged. */
async function api<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(t('không kết nối được tới ứng dụng nền ({base})', { base: BASE }));
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    let reason = text.slice(0, 300);
    if (data && typeof data === 'object' && 'error' in data) reason = String(data.error);
    throw new Error(reason ? `${reason}` : t('lỗi {status}', { status: res.status }));
  }
  return data as T;
}

const inputCls = 'w-full rounded-md border border-white/15 bg-[#020617] px-2 py-1.5 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500/60'; // plan-exempt — plans/261124-source-adapters/plan.md: placeholder contrast above 4.5:1
const selectCls = 'rounded-md border border-white/15 bg-[#020617] px-2 py-1 text-xs text-slate-100 focus:outline-none focus:border-sky-500/60 disabled:opacity-60'; // the native list is drawn dark (style colorScheme below), the old one was white with pale text
const btnCls = 'rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-xs text-slate-100 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed';
const primaryCls = 'rounded-md border border-sky-400 bg-sky-400 px-2.5 py-1 text-xs font-semibold text-[#02263a] hover:bg-sky-300 disabled:opacity-40 disabled:cursor-not-allowed';
const darkList = { colorScheme: 'dark' } as const;

const NEW = '__new__'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 44, T123/T124): the last choice of a project select; it swaps the select of that row for a box to type the name of a new project

/** The box that replaces a project select while a new name is typed. Enter makes it, Esc gives up; a name `mg` would refuse is answered here, without a call. */
function NewProjectField({ label, onCreate, onCancel }: { label: string; onCreate: (name: string) => void; onCancel: () => void }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const submit = () => {
    const checked = newProjectCheck(text);
    if (!checked.ok) {
      setProblem(checked.reason);
      return;
    }
    if (checked.project === null) {
      setProblem(t('Gõ tên dự án mới.'));
      return;
    }
    onCreate(checked.project);
  };
  return (
    <span className="flex flex-col gap-1">
      <span className="flex items-center gap-1">
        <input
          autoFocus
          className={`${inputCls} w-40`}
          value={text}
          placeholder={t('tên dự án mới')}
          aria-label={label}
          onChange={(e) => { setText(e.target.value); setProblem(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') onCancel(); }}
        />
        <button type="button" className={primaryCls} onClick={submit}>{t('Tạo')}</button>
        <button type="button" className={btnCls} onClick={onCancel}>{t('Huỷ')}</button>
      </span>
      {problem && <span role="alert" className="text-[11px] text-rose-300">{problem}</span>}
    </span>
  );
}
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91); living-docs-exempt — the codes tab uses the one table frame, described in the plan
const CODE_CHIPS: ScreenChip<ScopeRow>[] = [
  { id: 'all', label: t('Tất cả'), keep: () => true, tone: 'sky' },
  { id: 'unassigned', label: t('Chưa gán'), keep: (r) => r.projects.length === 0, tone: 'amber' },
  { id: 'github', label: 'GitHub', keep: (r) => r.source === 'github', tone: 'slate' },
  { id: 'backlog', label: 'Backlog', keep: (r) => r.source === 'backlog', tone: 'slate' },
];

function formatAt(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? at : d.toLocaleString(locale());
}

const STEP_NAMES_KEY = [t('Thiết lập'), t('Khoá'), t('Kiểm tra'), t('Bật')] as const;
const STEP_NAMES_PLAIN = [t('Thiết lập'), t('Kiểm tra'), t('Bật')] as const; // a source with no key: gh and the Backlog MCP server hold the login (plan Phase 29, threshold T81)
/** What stands in place of the key box, in words: where the login of this source lives. */
const LOGIN_NOTE: Record<string, string> = {
  github: t('Không cần dán khoá: GitHub dùng tài khoản `gh` đã đăng nhập trên máy (một lần, chạy `gh auth login`), dùng chung cho mọi kho. Bấm "Lưu và kiểm tra" để thấy đang đăng nhập là ai.'),
  backlog: t('Không cần dán khoá: máy chủ MCP của Backlog giữ đăng nhập (một tài khoản dùng chung cho mọi mã dự án). Để trống địa chỉ thì dùng địa chỉ mặc định.'),
  folder: t('Thư mục trên máy này, không cần đăng nhập.'),
};
function Steps({ states }: { states: StepState[] }) {
  const names = states.length === 3 ? STEP_NAMES_PLAIN : STEP_NAMES_KEY;
  return (
    <ol className="flex flex-wrap gap-x-4 gap-y-1" aria-label={t('Các bước của một kết nối')}>
      {names.map((name, i) => {
        const s = states[i];
        return (
          <li key={name} className={`flex items-center gap-1.5 text-[11px] ${s === 'done' ? 'text-emerald-400' : s === 'now' ? 'text-sky-400' : 'text-slate-400'}`} aria-current={s === 'now' ? 'step' : undefined}>
            <span className={`grid h-[18px] w-[18px] place-items-center rounded-full border text-[10px] ${s === 'done' ? 'border-emerald-400 bg-emerald-400/15' : s === 'now' ? 'border-sky-400' : 'border-white/25'}`}>{s === 'done' ? '✓' : i + 1}</span>
            {name}
          </li>
        );
      })}
    </ol>
  );
}

/** The form that adds a connection of one source. It saves the connection (switched off), stores the key, then checks it; the parent shows the connection afterwards. */
function AddForm({ source, onSubmit }: { source: KnownSource; onSubmit: (body: { name: string; source: string; settings: Record<string, string>; credential_env?: string }, key: string) => Promise<void> }) {
  const [name, setName] = useState(`${source.name}-chinh`);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [key, setKey] = useState('');
  const [variable, setVariable] = useState('');
  const [variableEdited, setVariableEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const withKey = needsKey(source.name);
  const credVar = variableEdited ? variable : defaultCredentialVar(name);
  const missing = source.settings.some((s) => s.required && (settings[s.key] ?? '').trim() === '');
  const ready = name.trim() !== '' && !missing;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const cleaned: Record<string, string> = {};
    for (const s of source.settings) {
      const v = (settings[s.key] ?? '').trim();
      if (v) cleaned[s.key] = v;
    }
    const body: { name: string; source: string; settings: Record<string, string>; credential_env?: string } = { name: name.trim(), source: source.name, settings: cleaned };
    if (withKey && key !== '' && credVar !== '') body.credential_env = credVar;
    try {
      await onSubmit(body, key);
      setKey(''); // the key never stays in the screen
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
      <div>
        <div className="text-sm font-semibold">{t('Thêm kết nối: {name}', { name: sourceName(source.name, source.label) })}</div>
        <div className="mt-0.5 text-[11px] text-slate-400">{t('Chỉ đọc. App không bao giờ ghi lên nguồn này.')}</div>
      </div>
      <Steps states={stepStates({ saved: false, keyOk: false, checked: false, enabled: false, withKey })} />
      {!withKey && LOGIN_NOTE[source.name] && <div className="text-[11px] text-slate-400">{LOGIN_NOTE[source.name]}</div>}
      <label className="flex flex-col gap-1 text-[11px] text-slate-400">
        {t('Tên kết nối')} <span className="sr-only">{t('(bắt buộc)')}</span>
        <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      {source.settings.map((s) => (
        <label key={s.key} className="flex flex-col gap-1 text-[11px] text-slate-400">
          <span>
            {s.key} {s.required && <span className="text-rose-400">*</span>}
          </span>
          <input className={inputCls} value={settings[s.key] ?? ''} onChange={(e) => setSettings((p) => ({ ...p, [s.key]: e.target.value }))} placeholder={s.example} required={s.required} />
        </label>
      ))}
      {withKey && (
        <div className="flex flex-col gap-1.5">
          <label className="flex flex-col gap-1 text-[11px] text-slate-400">
            {t('Khoá chỉ đọc (không bắt buộc ở bước này)')}
            <input type="password" autoComplete="off" className={inputCls} value={key} onChange={(e) => setKey(e.target.value)} placeholder={t('Dán khoá chỉ-đọc vào đây')} />
          </label>
          <div className="text-[10px] text-slate-400">{t('Lưu vào Keychain của máy (chỉ macOS; hệ khác đặt biến môi trường).')}</div>
          <details className="text-[11px] text-slate-400">
            <summary className="cursor-pointer">{t('Tên biến lưu khoá (nâng cao)')}</summary>
            <input
              className={`${inputCls} mt-1.5 font-mono`}
              value={credVar}
              onChange={(e) => { setVariable(e.target.value.toUpperCase()); setVariableEdited(true); }}
              pattern="[A-Z][A-Z0-9_]*"
              aria-label={t('Tên biến lưu khoá')}
              autoComplete="off"
            />
          </details>
        </div>
      )}
      {error && (
        <div role="alert" className="text-xs text-rose-300">
          {error}
        </div>
      )}
      <div className="flex items-center gap-2">
        <button type="submit" className={primaryCls} disabled={busy || !ready}>
          {busy ? t('Đang lưu và kiểm tra…') : t('Lưu và kiểm tra')}
        </button>
      </div>
      <div className="text-[11px] text-slate-400">{t('Lưu xong, kết nối ở trạng thái tắt; chỉ bật được khi mọi bước kiểm tra đều đạt.')}</div>
    </form>
  );
}

export function ConnectionsView() {
  const [data, setData] = useState<ConnectionsPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [steps, setSteps] = useState<Record<string, CheckResult>>({});
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [keyInput, setKeyInput] = useState<Record<string, string>>({});
  const [mapError, setMapError] = useState<string | null>(null);
  const [tab, setTab] = useState<'connections' | 'codes'>('connections');
  const [sel, setSel] = useState<Selection>(null);
  const [codeSource, setCodeSource] = useState('github');
  const [codeScope, setCodeScope] = useState('');
  const [codeProject, setCodeProject] = useState('');
  const [newProject, setNewProject] = useState(''); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 43, T120/T121): a name here puts the code under a NEW project, and makes the registry when it is not there yet
  const [naming, setNaming] = useState<string | null>(null); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 44, T123): which row is typing a new project name ("r:source:scope" in the table, "d:scope" in the discover list)
  const [codeMsg, setCodeMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [freshCode, setFreshCode] = useState<string | null>(null);
  const [codeBusy, setCodeBusy] = useState(false);
  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 30, threshold T87): the codes a source shows that the project registry lacks (`mg source discover`, reads only), to tick and put under a project
  const [discSource, setDiscSource] = useState<'github' | 'backlog'>('github');
  const [discOwner, setDiscOwner] = useState<string | null>(null); // null: not typed yet, the box shows the owner most codes belong to
  const [disc, setDisc] = useState<{ phase: 'idle' | 'loading' | 'done' | 'error'; error?: string; seen: number; listed: number; truncated: boolean; owner: string; found: string[] }>({ phase: 'idle', seen: 0, listed: 0, truncated: false, owner: '', found: [] });
  const [discPicked, setDiscPicked] = useState<Map<string, string>>(new Map());
  const [discChosen, setDiscChosen] = useState<Set<string>>(new Set());
  const [discRefused, setDiscRefused] = useState<Record<string, string>>({});
  const [discMsg, setDiscMsg] = useState<string | null>(null);
  const [discBusy, setDiscBusy] = useState(false);
  const [discOpen, setDiscOpen] = useState(false); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91); living-docs-exempt — the "Lấy danh sách" card is a closed details that opens on its first fetch

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api<ConnectionsPayload>('GET', '/api/connections');
      setData(d);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const setRowBusy = (name: string, v: boolean) => setBusy((p) => ({ ...p, [name]: v }));
  const setErr = (name: string, msg: string | null) =>
    setRowError((p) => {
      const next = { ...p };
      if (msg === null) delete next[name];
      else next[name] = msg;
      return next;
    });

  // The two URLs are written out (not built from the action) so tests/policy-checks/desktop-ui-routes.test.mjs can compare each with a route of the server; plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b).
  const ACTION_URL = {
    check: (n: string) => `/api/connections/${encodeURIComponent(n)}/check`,
    enable: (n: string) => `/api/connections/${encodeURIComponent(n)}/enable`,
  } as const;
  const runCheck = async (name: string, action: keyof typeof ACTION_URL) => {
    setRowBusy(name, true);
    setErr(name, null);
    try {
      const r = await api<CheckResult>('POST', ACTION_URL[action](name));
      setSteps((p) => ({ ...p, [name]: r }));
    } catch (err) {
      setErr(name, err instanceof Error ? err.message : String(err));
    } finally {
      setRowBusy(name, false);
      await reload();
    }
  };

  const disable = async (name: string) => {
    setRowBusy(name, true);
    setErr(name, null);
    try {
      await api('POST', `/api/connections/${encodeURIComponent(name)}/disable`);
      setSteps((p) => {
        const next = { ...p };
        delete next[name];
        return next;
      });
    } catch (err) {
      setErr(name, err instanceof Error ? err.message : String(err));
    } finally {
      setRowBusy(name, false);
      await reload();
    }
  };

  const storeKey = async (variable: string, value: string) => {
    await api('PUT', '/api/connections/credential', { credential_env: variable, value });
  };

  const saveKey = async (name: string, variable: string) => {
    const value = keyInput[variable] ?? '';
    if (!value) return;
    setRowBusy(name, true);
    setErr(name, null);
    try {
      await storeKey(variable, value);
    } catch (err) {
      setErr(name, err instanceof Error ? err.message : String(err));
    } finally {
      setKeyInput((p) => ({ ...p, [variable]: '' })); // the key never stays in the screen
      setSteps((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== name))); // the old result is stale once the key changes
      setRowBusy(name, false);
      await reload();
    }
  };

  const removeKey = async (name: string, variable: string) => {
    setRowBusy(name, true);
    setErr(name, null);
    try {
      await api('DELETE', `/api/connections/credential/${encodeURIComponent(variable)}`);
    } catch (err) {
      setErr(name, err instanceof Error ? err.message : String(err));
    } finally {
      setSteps((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== name))); // plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b): the old result is stale once the key changes
      setRowBusy(name, false);
      await reload();
    }
  };

  // plan-exempt — plans/261124-source-adapters/plan.md: layered review fix. A scope moves from its project to the chosen one (or to none): take it out of the old one first, then put it under the new
  // one, and put it back under the old one when the second step is refused (a Backlog key has one owner, so assigning it twice is refused by `mg`).
  const changeMap = async (row: ScopeRow, project: string) => {
    setMapError(null);
    const current = row.projects[0] ?? '';
    const call = (target: string, remove: boolean, fresh = false) =>
      api('POST', '/api/connections/map', { source: row.source, scope: row.scope, project: target, ...(remove ? { remove: true } : {}), ...(fresh ? newProjectFlag(target, scopes?.projects ?? []) : {}) });
    try {
      if (current && current !== project) await call(current, true);
      if (project) {
        try {
          await call(project, false, true);
        } catch (err) {
          let restored = '';
          if (current) {
            try {
              await call(current, false);
            } catch (back) {
              restored = t(' (đưa về {current} cũng thất bại: {reason}; kiểm tra file project-registry)', { current, reason: back instanceof Error ? back.message : String(back) }); // plan-exempt — plans/261124-source-adapters/plan.md: a failed restore is shown, not swallowed
            }
          }
          throw new Error(`${err instanceof Error ? err.message : String(err)}${restored}`);
        }
      }
    } catch (err) {
      setMapError(`${row.source} / ${row.scope}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      await reload();
    }
  };

  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 28, threshold T78): save the connection (off), store the key, then check it, in this order; the first refusal stops the chain and its words reach the form.
  // After the connection exists the panel shows it, so a failure of the key or of the check is shown there, on the connection.
  const addConnection = async (body: { name: string; source: string; settings: Record<string, string>; credential_env?: string }, key: string) => {
    await api('POST', '/api/connections', body);
    setSel({ kind: 'connection', name: body.name });
    setTab('connections');
    await reload();
    if (key !== '' && body.credential_env) {
      try {
        await storeKey(body.credential_env, key);
      } catch (err) {
        setErr(body.name, t('không lưu được khoá: {reason}', { reason: err instanceof Error ? err.message : String(err) }));
        await reload();
        return;
      }
    }
    await runCheck(body.name, 'check');
  };

  const sources = data?.known.sources ?? [];
  const connections = data?.connections.connections ?? [];
  const scopes = data?.scopes;
  const registryOk = scopes?.registry.ok ?? true;

  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 29, threshold T82): a new code (a repository, a Backlog key) goes under a project through the route that already assigns one; the shape is checked here only to answer a typo at once, `mg` stays the judge and its refusal is shown as it is.
  const addCode = async () => {
    const typed = newProjectCheck(newProject);
    if (!typed.ok) {
      setCodeMsg({ ok: false, text: typed.reason });
      return;
    }
    const project = typed.project ?? (codeProject || scopes?.projects[0] || '');
    const checked = checkCode(codeSource, codeScope, project, scopes?.scopes ?? []);
    if (!checked.ok) {
      setCodeMsg({ ok: false, text: checked.reason });
      return;
    }
    setCodeBusy(true);
    setCodeMsg(null);
    try {
      await api('POST', '/api/connections/map', { source: codeSource, scope: checked.scope, project, ...(typed.project ? { newProject: true } : {}) });
      setCodeMsg({ ok: true, text: typed.project ? t('Đã thêm {scope} vào dự án mới {project}.', { scope: checked.scope, project }) : t('Đã thêm {scope} vào dự án {project}.', { scope: checked.scope, project }) });
      setNewProject('');
      setFreshCode(checked.scope);
      setCodeScope('');
      await reload();
    } catch (err) {
      setCodeMsg({ ok: false, text: `${checked.scope}: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setCodeBusy(false);
    }
  };

  const fetchCandidates = async () => {
    const owner = (discOwner ?? commonOwner(scopes?.scopes ?? [])).trim();
    setDiscOpen(true);
    setDisc({ phase: 'loading', seen: 0, listed: 0, truncated: false, owner, found: [] });
    setDiscPicked(new Map());
    setDiscChosen(new Set());
    setDiscRefused({});
    setDiscMsg(null);
    try {
      const query = discSource === 'github' && owner !== '' ? `&owner=${encodeURIComponent(owner)}` : '';
      const r = await api<{ seen: number; listed: number; truncated: boolean; candidates: { scope: string }[] }>('GET', `/api/connections/discover?source=${discSource}${query}`);
      setDisc({ phase: 'done', seen: r.seen, listed: r.listed, truncated: r.truncated, owner, found: r.candidates.map((c) => c.scope) });
    } catch (err) {
      setDisc({ phase: 'error', error: err instanceof Error ? err.message : String(err), seen: 0, listed: 0, truncated: false, owner, found: [] });
    }
  };

  // the ticked codes go under their project one by one through the route that already assigns one; a code `mg` refuses stays in the table with its words, the others are added
  const addPicked = async () => {
    const todo = toAdd(disc.found, discPicked, discChosen);
    if (todo.length === 0) return;
    setDiscBusy(true);
    setDiscMsg(null);
    const refused: Record<string, string> = {};
    const added: string[] = [];
    for (const { scope, project } of todo) {
      try {
        await api('POST', '/api/connections/map', { source: discSource, scope, project, ...newProjectFlag(project, scopes?.projects ?? []) });
        added.push(scope);
      } catch (err) {
        refused[scope] = err instanceof Error ? err.message : String(err);
      }
    }
    setDisc((d) => ({ ...d, found: d.found.filter((s) => !added.includes(s)) }));
    setDiscChosen((c) => new Set([...c].filter((s) => !added.includes(s))));
    setDiscRefused(refused);
    setDiscMsg(Object.keys(refused).length > 0 ? t('Đã thêm {n} mã, {m} mã bị từ chối (xem dòng đỏ).', { n: added.length, m: Object.keys(refused).length }) : tn(added.length, 'Đã thêm {n} mã.', 'Added {n} code.', 'Added {n} codes.', { n: added.length }));
    if (added.length > 0) setFreshCode(added[0]);
    setDiscBusy(false);
    await reload();
  };
  const rows = useMemo(() => listRows(sources, connections), [sources, connections]);
  const byName = new Map(connections.map((c) => [c.name, c]));
  const knownByName = new Map(sources.map((s) => [s.name, s]));

  const first = rows[0];
  const fallback: Selection = first ? (first.kind === 'source' ? { kind: 'source', source: first.source } : { kind: 'connection', name: first.connection }) : null;
  const stale = sel && (sel.kind === 'connection' ? !byName.has(sel.name) : !knownByName.has(sel.source));
  const cur: Selection = sel && !stale ? sel : fallback;

  const openAdd = () => {
    const free = rows.find((r) => r.kind === 'source');
    setTab('connections');
    if (free && free.kind === 'source') setSel({ kind: 'source', source: free.source });
    else if (sources[0]) setSel({ kind: 'source', source: sources[0].name });
  };

  const pill = (c: Connection | null) =>
    c === null ? (
      <span className="rounded-full border border-white/20 px-2 py-0.5 text-[11px] text-slate-400">{t('Chưa nối')}</span>
    ) : !c.valid ? (
      <span className="rounded-full border border-rose-400/45 px-2 py-0.5 text-[11px] text-rose-400">{t('Cấu hình lỗi')}</span>
    ) : c.enabled ? (
      <span className="rounded-full border border-emerald-400/40 px-2 py-0.5 text-[11px] text-emerald-400">{t('Đang bật')}</span>
    ) : (
      <span className="rounded-full border border-white/20 px-2 py-0.5 text-[11px] text-slate-300">{t('Đang tắt')}</span>
    );

  const detail = (c: Connection) => {
    const isBusy = !!busy[c.name];
    const variable = c.credential_env;
    const saved = variable ? data?.keys[variable] === true : false;
    const result = steps[c.name];
    const err = rowError[c.name];
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-semibold">{c.name}</span>
            <span className="text-[11px] text-slate-400">{sourceName(c.source, knownByName.get(c.source)?.label)}</span>
          </div>
          {pill(c)}
          <button
            type="button"
            role="switch"
            aria-checked={c.enabled}
            aria-label={`${c.enabled ? t('Tắt') : t('Bật')} ${c.name}`}
            disabled={isBusy}
            onClick={() => void (c.enabled ? disable(c.name) : runCheck(c.name, 'enable'))}
            className={`relative h-[19px] w-[34px] flex-none rounded-full transition-colors disabled:opacity-50 ${c.enabled ? 'bg-emerald-400' : 'bg-white/15'}`}
          >
            <span className={`absolute top-[2px] h-[15px] w-[15px] rounded-full bg-white transition-all ${c.enabled ? 'left-[17px]' : 'left-[2px]'}`} />
          </button>
        </div>
        <Steps states={stepStates({ saved: true, keyOk: variable ? saved : true, checked: c.last_check?.ok === true, enabled: c.enabled, withKey: variable !== null })} />
        <div className="text-[11px] text-slate-400">{c.last_check ? (c.last_check.ok ? t('Kiểm tra lần cuối: đạt ({at})', { at: formatAt(c.last_check.at) }) : t('Kiểm tra lần cuối: không đạt ({at})', { at: formatAt(c.last_check.at) })) : t('Chưa kiểm tra')}</div>
        {Object.keys(c.settings).length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(c.settings).map(([k, v]) => (
              <span key={k} className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                {k}={v}
              </span>
            ))}
          </div>
        )}
        {variable && (
          <div className="flex flex-wrap items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 text-slate-500" />
            <code className="rounded bg-white/10 px-1.5 py-0.5 text-[10px]">{variable}</code>
            {saved ? (
              <>
                <span className="text-[11px] text-emerald-400">{t('đã lưu')}</span>
                <button type="button" className="text-[11px] text-slate-400 underline hover:text-slate-200" disabled={isBusy} onClick={() => void removeKey(c.name, variable)}>
                  {t('Xoá khoá')}
                </button>
              </>
            ) : (
              <span className={`text-[11px] ${data?.key_store_error ? 'text-amber-300' : 'text-rose-400'}`}>{data?.key_store_error ? t('không đọc được kho khoá') : t('chưa lưu khoá')}</span>
            )}
            <input
              type="password"
              autoComplete="off"
              aria-label={t('Khoá cho biến {variable}', { variable })}
              className={`${inputCls} max-w-[14rem]`}
              placeholder={saved ? t('Dán khoá mới để thay') : t('Dán khoá chỉ-đọc vào đây')}
              value={keyInput[variable] ?? ''}
              onChange={(e) => setKeyInput((p) => ({ ...p, [variable]: e.target.value }))}
            />
            <button type="button" className={btnCls} disabled={isBusy || !(keyInput[variable] ?? '')} onClick={() => void saveKey(c.name, variable)}>
              {t('Lưu vào Keychain')}
            </button>
            <span className="text-[10px] text-slate-400">{t('chỉ macOS; hệ khác đặt biến môi trường')}</span>
          </div>
        )}
        <div className="flex items-center gap-2">
          <button type="button" className={btnCls} disabled={isBusy} onClick={() => void runCheck(c.name, 'check')}>
            {isBusy ? t('Đang chạy…') : t('Kiểm tra')}
          </button>
          <button type="button" className={btnCls} onClick={() => setSel({ kind: 'source', source: c.source })}>
            {t('Thêm một kết nối nữa cho nguồn này')}
          </button>
        </div>
        {err && (
          <div role="alert" className="text-xs text-rose-300">
            {err}
          </div>
        )}
        {result && (
          <ul className="flex flex-col gap-0.5 rounded-lg border border-white/10 bg-white/[0.02] p-2.5 text-xs">
            {result.steps.map((s) => (
              <li key={s.step} className={s.ok ? 'text-emerald-400' : 'text-rose-400'}>
                {s.ok ? '✓' : '✗'} {s.step}
                {!s.ok && s.fix ? <span className="text-slate-300"> — {s.fix}</span> : null}
              </li>
            ))}
            {!result.ok && <li className="mt-1 text-[11px] text-slate-400">{t('Chỉ bật được khi mọi bước đều đạt.')}</li>}
          </ul>
        )}
      </div>
    );
  };

  const panel = () => {
    if (!cur) return <div className="text-xs text-slate-400">{t('Chưa có nguồn nào để nối.')}</div>;
    if (cur.kind === 'source') {
      const known = knownByName.get(cur.source);
      return known ? <AddForm key={known.name} source={known} onSubmit={addConnection} /> : null;
    }
    const c = byName.get(cur.name);
    return c ? detail(c) : null;
  };

  const curKey = cur ? (cur.kind === 'source' ? `s:${cur.source}` : `c:${cur.name}`) : '';

  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91); living-docs-exempt — the codes tab uses the one table frame, described in the plan. The columns need the live registry, so they are built here, not in a hook (the tab is a conditional branch of the render).
  const NONE = '__none__'; // the shared Select cannot hold an empty value; this stands for "no project"
  const sourceLabel = (source: string) => sourceName(source, knownByName.get(source)?.label);
  const codeColumns: Column<ScopeRow>[] = scopes
    ? [
        { id: 'scope', header: t('Mã'), mono: true, sort: (r) => r.scope, cell: (r) => <><code className="rounded bg-white/10 px-1.5 py-0.5">{r.scope}</code>{r.scope === freshCode && <span className="ml-2 rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2 py-0.5 font-sans text-[10px] text-emerald-300">{t('mới thêm')}</span>}</> },
        { id: 'source', header: t('Nguồn'), align: 'center', sort: (r) => sourceLabel(r.source), cell: (r) => <span className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] text-slate-300">{sourceLabel(r.source)}</span> },
        {
          id: 'project',
          header: t('Dự án trong MG'),
          sort: (r) => r.projects.join(' + '),
          cell: (r) => {
            const full = scopes.scopes.find((s) => s.source === r.source && s.scope === r.scope);
            const extra = r.projects.filter((p) => !scopes.projects.includes(p));
            return (
              naming === `r:${r.source}:${r.scope}` ? (
                <NewProjectField label={t('Dự án mới của mã {scope}', { scope: r.scope })} onCreate={(name) => { setNaming(null); if (full) void changeMap(full, name); }} onCancel={() => setNaming(null)} />
              ) : (
              <span title={r.projects.length > 1 ? t('Mã này thuộc nhiều dự án: sửa trong sổ dự án (projects/00-project-registry.md)') : undefined}>
                <Select
                  ariaLabel={t('Dự án của mã {scope} ({source})', { scope: r.scope, source: sourceLabel(r.source) })}
                  className="w-48"
                  disabled={(!registryOk && !scopes.registry.missing) || r.projects.length > 1 || !full}
                  value={r.projects[0] ?? NONE}
                  onChange={(v) => { if (v === NEW) setNaming(`r:${r.source}:${r.scope}`); else if (full) void changeMap(full, v === NONE ? '' : v); }}
                  options={[{ value: NONE, label: t('chưa gán') }, ...scopes.projects.map((p) => ({ value: p, label: p })), ...extra.map((p) => ({ value: p, label: p })), { value: NEW, label: t('+ dự án mới…') }]}
                />
              </span>
              )
            );
          },
        },
      ]
    : [];
  const discColumns: Column<string>[] = scopes
    ? [
        { id: 'scope', header: t('Mã'), mono: true, sort: (s) => s, cell: (s) => <code className="rounded bg-white/10 px-1.5 py-0.5">{s}</code> },
        {
          id: 'project',
          header: t('Dự án'),
          cell: (s) => {
            const suggestion = discSource === 'github' ? suggestProject(s.split('/').pop() ?? s, scopes.projects) : null;
            const chosenProject = discPicked.get(s) ?? '';
            return (
              <div className="flex items-center gap-2">
                {naming === `d:${s}` ? (
                  <NewProjectField label={t('Dự án mới của {scope}', { scope: s })} onCreate={(name) => { setDiscPicked((m) => new Map(m).set(s, name)); setDiscChosen((c) => new Set(c).add(s)); setNaming(null); }} onCancel={() => setNaming(null)} />
                ) : (
                <Select
                  ariaLabel={t('Dự án của {scope}', { scope: s })}
                  className="w-48"
                  value={chosenProject === '' ? NONE : chosenProject}
                  onChange={(raw) => {
                    if (raw === NEW) {
                      setNaming(`d:${s}`);
                      return;
                    }
                    const v = raw === NONE ? '' : raw;
                    setDiscPicked((m) => new Map(m).set(s, v));
                    if (v) setDiscChosen((c) => new Set(c).add(s));
                  }}
                  options={[{ value: NONE, label: t('chọn dự án…') }, ...scopes.projects.map((p) => ({ value: p, label: p })), ...(chosenProject !== '' && !scopes.projects.includes(chosenProject) ? [{ value: chosenProject, label: t('{project} (mới)', { project: chosenProject }) }] : []), { value: NEW, label: t('+ dự án mới…') }]}
                />
                )}
                {suggestion && suggestion !== chosenProject && (
                  <button type="button" className={btnCls} onClick={() => { setDiscPicked((m) => new Map(m).set(s, suggestion)); setDiscChosen((c) => new Set(c).add(s)); }}>
                    {t('gợi ý: {suggestion}', { suggestion })}
                  </button>
                )}
              </div>
            );
          },
        },
      ]
    : [];

  return (
    <div className={`relative h-full w-full p-6 text-slate-100 ${tab === 'codes' ? 'overflow-hidden' : 'overflow-y-auto'}`}>
      <div className={`mx-auto flex max-w-6xl flex-col gap-4 ${tab === 'codes' ? 'h-full min-h-0' : ''}`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold">{t('Kết nối nguồn')}</h1>
            <p className="mt-1 text-xs text-slate-400">
              {t('Nơi công việc của bạn nằm. Bật kết nối nào thì các kỹ năng mới đọc từ đó. Chỉ đọc, không bao giờ ghi lên nguồn.')}
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" className={btnCls} onClick={() => void reload()} disabled={loading}>
              <RefreshCw className={`mr-1 inline h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              {t('Tải lại')}
            </button>
            <button type="button" className={primaryCls} onClick={openAdd} disabled={!data || sources.length === 0}>
              <Plus className="mr-1 inline h-3 w-3" />
              {t('Thêm kết nối')}
            </button>
          </div>
        </div>

        {loadError && (
          <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
            {t('Không tải được danh sách kết nối: {error}', { error: loadError })}
          </div>
        )}
        <Waiting cover loading={!data && !loadError} job={t('Đang đọc các kết nối')} />

        {data && data.connections.problems.length > 0 && (
          <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-300">
            {data.connections.problems.map((p) => (
              <div key={p}>{p}</div>
            ))}
          </div>
        )}

        {data?.key_store_error && (
          <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-300">
            {t('Không đọc được kho khoá của hệ điều hành: {error}', { error: data.key_store_error })}
          </div>
        )}

        {data && (
          <>
            <div className="flex gap-1.5" role="tablist" aria-label={t('Màn Kết nối nguồn')}>
              <button type="button" role="tab" aria-selected={tab === 'connections'} onClick={() => setTab('connections')} className={`rounded-md border px-3 py-1 text-xs ${tab === 'connections' ? 'border-sky-500/50 bg-sky-500/15 text-sky-300' : 'border-white/10 text-slate-300 hover:bg-white/5'}`}>
                {t('Kết nối')}
              </button>
              <button type="button" role="tab" aria-selected={tab === 'codes'} onClick={() => setTab('codes')} className={`rounded-md border px-3 py-1 text-xs ${tab === 'codes' ? 'border-sky-500/50 bg-sky-500/15 text-sky-300' : 'border-white/10 text-slate-300 hover:bg-white/5'}`}>
                {t('Mã và dự án · {n}', { n: scopes?.scopes.length ?? 0 })}
              </button>
            </div>

            {tab === 'connections' && (
              <div className="flex flex-col items-start gap-3 lg:flex-row">
                <div role="list" aria-label={t('Nguồn và kết nối')} className="w-full flex-[1.3] overflow-hidden rounded-lg border border-white/10 bg-white/[0.03]">
                  {rows.map((r) => {
                    const c = r.kind === 'connection' ? byName.get(r.connection) ?? null : null;
                    const k = knownByName.get(r.source);
                    return (
                      <button
                        key={r.key}
                        type="button"
                        role="listitem"
                        aria-current={r.key === curKey}
                        onClick={() => setSel(r.kind === 'source' ? { kind: 'source', source: r.source } : { kind: 'connection', name: r.connection })}
                        className={`flex w-full items-center gap-3 border-b border-white/[0.06] px-3 py-2.5 text-left hover:bg-white/[0.04] ${r.key === curKey ? 'bg-sky-500/10 shadow-[inset_3px_0_0_rgb(56,189,248)]' : ''}`}
                      >
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="text-[13px] font-semibold">{sourceName(r.source, k?.label)}</span>
                          <span className="truncate text-[11px] text-slate-400">{c ? `${c.name} · ${c.last_check ? (c.last_check.ok ? t('kiểm tra đạt, {at}', { at: formatAt(c.last_check.at) }) : t('kiểm tra không đạt, {at}', { at: formatAt(c.last_check.at) })) : t('chưa kiểm tra')}` : t('chưa nối')}</span>
                        </span>
                        {pill(c)}
                      </button>
                    );
                  })}
                  {rows.length === 0 && <div className="p-3 text-xs text-slate-400">{t('Máy chủ không báo nguồn nào.')}</div>}
                </div>
                <div className="w-full flex-1 rounded-lg border border-white/10 bg-white/[0.03] p-4">{panel()}</div>
              </div>
            )}

            {tab === 'codes' && scopes && (
              <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-white/10 bg-white/[0.03] p-4">
                {!registryOk && scopes.registry.missing && (
                  <div role="status" className="mb-2 rounded-md border border-white/10 bg-white/[0.04] p-2 text-xs text-slate-300">
                    {t('Chưa có sổ dự án (projects/00-project-registry.md), nên các mã chỉ để xem. Gõ một tên ở ô "Dự án mới" của mục "Thêm mã vào một dự án" để tạo sổ trong kho ghi chú của bạn.')}
                  </div>
                )}
                {!registryOk && !scopes.registry.missing && (
                  <div role="alert" className="mb-2 rounded-md border border-rose-500/40 bg-rose-500/10 p-2 text-xs text-rose-300">
                    {t('Không đọc được danh sách dự án: {error}', { error: scopes.registry.error ?? t('không rõ lỗi') })}
                  </div>
                )}
                <details open={discOpen} onToggle={(e) => setDiscOpen(e.currentTarget.open)} className="mb-3 flex-none rounded-md border border-white/10 bg-white/[0.02]">
                <summary className="cursor-pointer px-3 py-2 text-[13px] font-semibold">{t('Lấy danh sách mã từ nguồn')}</summary>
                <div className="flex max-h-[60vh] flex-col gap-2.5 overflow-auto p-3 pt-1">
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="flex flex-col gap-1 text-[11px] text-slate-400">
                      {t('Nguồn')}
                      <select className={selectCls} style={darkList} value={discSource} onChange={(e) => { setDiscSource(e.target.value as 'github' | 'backlog'); setDisc({ phase: 'idle', seen: 0, listed: 0, truncated: false, owner: '', found: [] }); }}>
                        {(['github', 'backlog'] as const).map((k) => (
                          <option key={k} value={k}>{sourceName(k, knownByName.get(k)?.label)}</option>
                        ))}
                      </select>
                    </label>
                    {discSource === 'github' && (
                      <label className="flex min-w-[12rem] flex-col gap-1 text-[11px] text-slate-400">
                        {t('Chủ sở hữu (tổ chức hoặc người)')}
                        <input className={inputCls} value={discOwner ?? commonOwner(scopes.scopes)} onChange={(e) => setDiscOwner(e.target.value)} aria-label={t('Chủ sở hữu GitHub')} />
                      </label>
                    )}
                    <button type="button" className={primaryCls} disabled={disc.phase === 'loading'} onClick={() => void fetchCandidates()}>
                      {disc.phase === 'loading' ? t('Đang lấy…') : t('Lấy danh sách')}
                    </button>
                  </div>
                  {disc.phase === 'idle' && <div className="text-[11px] text-slate-400">{discSource === 'github' ? t('Dùng `gh` đã đăng nhập. Chỉ liệt kê repo chưa có trong sổ dự án, bỏ repo lưu trữ.') : t('Dùng máy chủ MCP của Backlog. Chỉ liệt kê dự án chưa có trong sổ dự án, bỏ dự án lưu trữ.')} {t('Lấy danh sách không ghi gì.')}</div>}
                  {disc.phase === 'loading' && <div role="status" className="text-xs text-slate-300">{discSource === 'github' ? t('Đang hỏi GitHub về {owner}…', { owner: disc.owner || t('các chủ sở hữu trong sổ dự án') }) : t('Đang hỏi máy chủ MCP của Backlog…')}</div>}
                  {disc.phase === 'error' && (
                    <div role="alert" className="text-xs text-rose-300">
                      {t('{error}. Vẫn thêm tay được ở khung bên dưới.', { error: disc.error ?? '' })}
                    </div>
                  )}
                  {disc.phase === 'done' && disc.found.length === 0 && (
                    <div role="status" className="text-xs text-emerald-300">
                      {discMsg ?? (disc.seen === 0 ? t('Nguồn không trả mã nào.') : t('Thấy {n}, cả {n} đã có trong sổ dự án. Không có gì mới.', { n: disc.seen }))}
                    </div>
                  )}
                  {disc.phase === 'done' && disc.found.length > 0 && (
                    <div className="flex flex-col gap-2">
                      <div className="text-[11px] text-slate-400">
                        {t('Thấy {seen}; {listed} đã có trong sổ dự án, {missing} chưa có. Chọn dự án cho từng mã rồi tick.', { seen: disc.seen, listed: disc.listed, missing: disc.found.length })}
                        {disc.truncated ? t(' Chỉ đọc 1.000 repo đầu của mỗi chủ sở hữu.') : ''}
                      </div>
                      <div className="h-[22rem] flex-none overflow-hidden rounded-md border border-white/10">
                        <DataScreen<string>
                          storageKey="codes-discover"
                          icon={<ListChecks className="h-4 w-4" />}
                          title={t('Mã tìm thấy')}
                          unit={t('mã')}
                          rows={disc.found}
                          rowKey={(s) => s}
                          columns={discColumns}
                          selection={{
                            chosen: discChosen,
                            onToggle: (key, on) => setDiscChosen((c) => { const n = new Set(c); if (on) n.add(key); else n.delete(key); return n; }),
                            onTogglePage: (keys, on) => setDiscChosen((c) => { const n = new Set(c); for (const k of keys) { if (on) n.add(k); else n.delete(k); } return n; }),
                          }}
                          rowExtra={(s) =>
                            discRefused[s] ? (
                              <tr>
                                <td colSpan={3} role="alert" className="border-b border-white/5 px-4 py-1 text-[11px] text-rose-300">
                                  {discRefused[s]}
                                </td>
                              </tr>
                            ) : null
                          }
                          actions={
                            <>
                              {discSource === 'github' && (
                                <button
                                  type="button"
                                  className={btnCls}
                                  onClick={() => {
                                    const next = new Map(discPicked);
                                    const ticked = new Set(discChosen);
                                    for (const s of disc.found) {
                                      const p = suggestProject(s.split('/').pop() ?? s, scopes.projects);
                                      if (p) { next.set(s, p); ticked.add(s); }
                                    }
                                    setDiscPicked(next);
                                    setDiscChosen(ticked);
                                  }}
                                >
                                  {t('Nhận các gợi ý theo tên')}
                                </button>
                              )}
                              <button type="button" className={primaryCls} disabled={discBusy || toAdd(disc.found, discPicked, discChosen).length === 0 || !registryOk} onClick={() => void addPicked()}>
                                {discBusy ? t('Đang thêm…') : tn(toAdd(disc.found, discPicked, discChosen).length, 'Thêm {n} mã đã chọn', 'Add {n} selected code', 'Add {n} selected codes', { n: toAdd(disc.found, discPicked, discChosen).length })}
                              </button>
                            </>
                          }
                        />
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {discSource === 'github' ? t('Gợi ý chỉ theo tên và có thể sai; chưa có gì được ghi cho tới khi bấm Thêm. ') : ''}{t('Chỉ thêm mã đã tick và đã chọn dự án.')}
                      </div>
                      {discMsg && <div role="status" className="text-xs text-slate-300">{discMsg}</div>}
                    </div>
                  )}
                </div>
                </details>
                <details className="mb-3 flex-none rounded-md border border-white/10 bg-white/[0.02]">
                <summary className="cursor-pointer px-3 py-2 text-[13px] font-semibold">{t('Thêm mã vào một dự án')}</summary>
                <div className="flex max-h-[60vh] flex-col gap-2 overflow-auto p-3 pt-1">
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="flex flex-col gap-1 text-[11px] text-slate-400">
                      {t('Nguồn')}
                      <select className={selectCls} style={darkList} value={codeSource} onChange={(e) => { setCodeSource(e.target.value); setCodeMsg(null); }}>
                        {['github', 'backlog'].map((k) => (
                          <option key={k} value={k}>{sourceName(k, knownByName.get(k)?.label)}</option>
                        ))}
                      </select>
                    </label>
                    <label className="flex min-w-[14rem] flex-1 flex-col gap-1 text-[11px] text-slate-400">
                      {t('Mã')}
                      <input
                        className={inputCls}
                        value={codeScope}
                        placeholder={codeSource === 'github' ? t('owner/repo, ví dụ AcmeHQ/billing-worker') : t('chữ hoa, ví dụ PWXY')}
                        onChange={(e) => setCodeScope(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') void addCode(); }}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-[11px] text-slate-400">
                      {t('Dự án')}
                      <select className={selectCls} style={darkList} value={codeProject || scopes.projects[0] || ''} onChange={(e) => setCodeProject(e.target.value)} aria-label={t('Dự án của mã mới')}>
                        {scopes.projects.map((p) => (
                          <option key={p} value={p}>{p}</option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-[11px] text-slate-400">
                      {t('Hoặc dự án mới')}
                      <input className={inputCls} value={newProject} placeholder={t('tên dự án mới, ví dụ billing')} aria-label={t('Dự án mới')} onChange={(e) => setNewProject(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void addCode(); }} />
                    </label>
                    <button type="button" className={primaryCls} disabled={codeBusy || (!registryOk && !scopes.registry.missing) || (newProject.trim() === '' && (!registryOk || scopes.projects.length === 0))} onClick={() => void addCode()}>
                      {codeBusy ? t('Đang thêm…') : t('Thêm mã')}
                    </button>
                  </div>
                  {codeMsg && (
                    <div role={codeMsg.ok ? 'status' : 'alert'} className={`text-xs ${codeMsg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                      {codeMsg.text}
                    </div>
                  )}
                </div>
                </details>
                {mapError && (
                  <div role="alert" className="mb-2 text-xs text-rose-300">
                    {mapError}
                  </div>
                )}
                {scopes.scopes.length === 0 ? (
                  <div className="text-xs text-slate-400">{t('Chưa có mã nào để gán dự án. Mã sẽ hiện ra sau khi một kết nối được bật.')}</div>
                ) : (
                  <div className="relative min-h-0 flex-1 overflow-hidden rounded-md border border-white/10">
                    <DataScreen<ScopeRow>
                      storageKey="codes"
                      icon={<Tags className="h-4 w-4" />}
                      title={t('Mã và dự án')}
                      unit={t('mã')}
                      rows={scopes.scopes}
                      rowKey={(r) => `${r.source}/${r.scope}`}
                      columns={codeColumns}
                      chips={CODE_CHIPS}
                      groupBy={{ key: (r) => (r.projects.length > 0 ? r.projects.join(' + ') : UNASSIGNED) }}
                      empty={t('Không có mã nào khớp với bộ lọc hiện tại.')}
                    />
                  </div>
                )}
                <div className="mt-2 text-[11px] text-slate-400">{t('Mã chưa gán dự án sẽ hiện là "chưa rõ dự án" và không bị đoán. Mã đang thuộc nhiều dự án chỉ sửa được trong sổ dự án.')}</div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
