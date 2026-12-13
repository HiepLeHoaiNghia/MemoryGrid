// plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer); living-docs-exempt — new view, the feature doc is updated by the integrator (docs/features/extensions/extension-learning/feature.md read first)
import { useCallback, useEffect, useRef, useState } from 'react';
import { Wrench } from 'lucide-react';
import { API_BASE } from '../lib/base';
import { t } from '../lib/i18n/core.ts';
import { DataScreen, type Column, type ScreenChip } from '../components/ui/data-screen'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91): the one table frame
import { Waiting } from '../components/ui/Loading'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 27, threshold T76)
import { toolMatches } from '../lib/search-scope'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 48, T134)

// The app's own server (lib/base.ts: port 4050, or the one the build names). VITE_MG_API points the screen at another copy (a build under test next to the installed app), the same way ConnectionsView does.
const BASE: string = API_BASE;

// The shapes of contract.md section 2. The server (`mg tools ... --json`) builds them; this screen only shows them.
type ToolStatus = 'fresh' | 'stale' | 'missing' | 'manual' | 'running' | 'stopped' | 'unpinned' | 'invalid' | 'refused' | 'error';
type ToolKind = 'cli' | 'mcp' | 'repo' | 'docs' | 'app' | 'service';
interface ToolOpen { type: 'url' | 'app'; target: string }
interface Tool {
  name: string;
  kind: ToolKind;
  origin: 'skill' | 'registry' | 'both';
  pinned: string | null;
  actual: string | null;
  status: ToolStatus;
  detail: string;
  installed_by: string;
  where: string | null;
  source: string | null;
  proof: 'ran' | 'read-only' | null;
  verified: string | null;
  ready: boolean | null;
  problems: string[];
  open: ToolOpen | null;
}
interface Unmanaged { name: string; version: string | null; installed_by: string; where: string | null }
interface ToolsPayload { schema: number; generated_at: string; tools: Tool[]; unmanaged: Unmanaged[] }
interface CheckStep { step: string; ok: boolean; fix?: string }
interface CheckResult { name: string; ok: boolean; status: ToolStatus; steps: CheckStep[] }
interface Proposal { name: string; action: 'install' | 'upgrade' | 'open' | 'learn' | 'none'; command: string | null; reason: string; needs_approval: boolean; run: boolean }

type Panel = { kind: 'check'; result: CheckResult } | { kind: 'command'; result: Proposal };
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91)

/** Calls the local server; a refusal throws the server's own error text unchanged. */
async function api<T>(method: 'GET' | 'POST', path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method });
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

const btnCls = 'rounded-md border border-white/10 bg-transparent px-2 py-0.5 text-[11px] text-slate-300 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed';
const accentBtnCls = 'rounded-md border border-sky-400 bg-transparent px-2 py-0.5 text-[11px] text-sky-400 hover:bg-sky-400/10 disabled:opacity-40 disabled:cursor-not-allowed';
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91): chips and paging are the frame's (DataScreen)

const KIND_LABEL: Record<ToolKind, string> = { cli: t('Dòng lệnh'), mcp: 'MCP', repo: t('Kho mã'), docs: t('Tài liệu'), app: t('Ứng dụng'), service: t('Dịch vụ') };

/** Status to the words and colours the approved mock uses (contract.md section 2). */
const ATTENTION: Record<string, true> = { stale: true, missing: true, unpinned: true, invalid: true, refused: true, error: true }; // plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
function statusView(status: string): { label: string; text: string; dot: string } {
  switch (status) {
    case 'fresh': return { label: t('Khớp'), text: 'text-emerald-400', dot: 'bg-emerald-400' };
    case 'stale': return { label: t('Cũ'), text: 'text-amber-400', dot: 'bg-amber-400' };
    case 'missing': return { label: t('Chưa cài'), text: 'text-red-400', dot: 'bg-red-400' };
    case 'manual': return { label: t('Kiểm tay'), text: 'text-sky-400', dot: 'bg-sky-400' };
    case 'running': return { label: t('Đang chạy'), text: 'text-emerald-400', dot: 'bg-emerald-400' };
    case 'stopped': return { label: t('Tắt'), text: 'text-slate-500', dot: 'bg-slate-500' };
    default: return { label: t('Cần chú ý'), text: 'text-amber-400', dot: 'bg-amber-400' };
  }
}

/** The "Chưa có skill" chip: installed things with no skill, and registry entries nobody has written a skill for. */
const hasNoSkill = (t: Tool) => t.origin === 'registry';

/** One row of the one table: a tool of the brain, or an installed thing that has no skill yet. */
interface ToolRow { key: string; tool: Tool | null; un: Unmanaged | null }
const kindOf = (r: ToolRow): string => (r.tool ? KIND_LABEL[r.tool.kind] ?? r.tool.kind : t('Đã cài, chưa có skill'));
const CHIPS: readonly ScreenChip<ToolRow>[] = [
  { id: 'all', label: t('Tất cả'), tone: 'sky', keep: () => true },
  { id: 'ok', label: t('Khớp'), tone: 'emerald', keep: (r) => r.tool?.status === 'fresh' },
  { id: 'attention', label: t('Cần chú ý'), tone: 'amber', keep: (r) => !!r.tool && ATTENTION[r.tool.status] === true },
  { id: 'noSkill', label: t('Chưa có skill'), tone: 'slate', keep: (r) => r.un !== null || (!!r.tool && hasNoSkill(r.tool)) },
];

function installedByLabel(x: { installed_by: string; where: string | null }): string {
  switch (x.installed_by) {
    case 'uv-tool': return 'uv tool';
    case 'brew': return 'brew';
    case 'npm': return 'npm';
    case 'local-checkout': return t('bản trong máy');
    case 'app-bundle': return t('ứng dụng');
    case 'none': return t('chưa cài');
    default: return x.where ? t('tệp {dir}', { dir: x.where.replace(/\/[^/]*$/, '') || x.where }) : t('không rõ');
  }
}

/** A commit hash (40 characters) would stretch the column; the full value stays in the tooltip. */ // plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
const shortVersion = (v: string): string => (v.length > 16 ? `${v.slice(0, 8)}…` : v);

/** The contract allows an open URL only on this machine; anything else is shown as text and not opened. */
const LOCAL_URL = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+(?:\/\S*)?$/;

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function ToolsView({ search = '' }: { search?: string } = {}) {
  const [data, setData] = useState<ToolsPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91): the filter chip lives in DataScreen
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [panels, setPanels] = useState<Record<string, Panel>>({});
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [checkingAll, setCheckingAll] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [learnFor, setLearnFor] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api<ToolsPayload>('GET', '/api/tools');
      setData(d);
      setLoadError(null);
    } catch (err) {
      setLoadError(errText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    return () => {
      clearTimeout(copiedTimer.current ?? undefined);
    };
  }, [reload]);

  const setRowBusy = (name: string, v: boolean) => setBusy((p) => ({ ...p, [name]: v }));
  const setErr = (name: string, msg: string | null) =>
    setRowError((p) => {
      const next = { ...p };
      if (msg === null) delete next[name];
      else next[name] = msg;
      return next;
    });
  const closePanel = (name: string) => {
    setPanels((p) => {
      const next = { ...p };
      delete next[name];
      return next;
    });
    setErr(name, null);
  };

  // The two URLs are written out (not built from the action) so tests/policy-checks/desktop-ui-routes.test.mjs can compare each with a route of the server.
  const ACTION_URL = {
    check: (n: string) => `/api/tools/${encodeURIComponent(n)}/check`,
    propose: (n: string) => `/api/tools/${encodeURIComponent(n)}/propose`,
  } as const;

  const runCheck = async (name: string) => {
    setRowBusy(name, true);
    setErr(name, null);
    try {
      const result = await api<CheckResult>('POST', ACTION_URL.check(name));
      setPanels((p) => ({ ...p, [name]: { kind: 'check', result } }));
    } catch (err) {
      setErr(name, errText(err));
    } finally {
      setRowBusy(name, false);
    }
  };

  // Asks for the text of a command. Nothing here runs it: the server only returns text and the person copies it.
  const runPropose = async (name: string) => {
    setRowBusy(name, true);
    setErr(name, null);
    try {
      const result = await api<Proposal>('POST', ACTION_URL.propose(name));
      setPanels((p) => ({ ...p, [name]: { kind: 'command', result } }));
    } catch (err) {
      setErr(name, errText(err));
    } finally {
      setRowBusy(name, false);
    }
  };

  const checkAll = async () => {
    if (!data) return;
    setCheckingAll(true);
    for (const t of data.tools) await runCheck(t.name);
    setCheckingAll(false);
  };

  const openTool = (tool: Tool) => {
    if (!tool.open) return;
    if (tool.open.type === 'app') {
      void runPropose(tool.name);
      return;
    }
    if (!LOCAL_URL.test(tool.open.target)) {
      setErr(tool.name, t('địa chỉ không phải của máy này, không mở: {target}', { target: tool.open.target }));
      return;
    }
    setErr(tool.name, null);
    window.open(tool.open.target, '_blank', 'noopener,noreferrer');
  };

  const copyText = async (key: string, text: string) => {
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      clearTimeout(copiedTimer.current ?? undefined);
      copiedTimer.current = setTimeout(() => setCopied(null), 1500);
    } catch {
      setCopyError(t('không chép được vào bộ nhớ tạm: hãy bôi đen và chép tay'));
    }
  };

  const tools = data?.tools ?? [];
  const unmanaged = data?.unmanaged ?? [];
  // one frame for both lists: the installed-without-skill rows are rows of the same table, shown under "Tất cả" and "Chưa có skill"
  const rows: ToolRow[] = [
    ...tools.map((t): ToolRow => ({ key: `t:${t.name}`, tool: t, un: null })),
    ...unmanaged.map((u): ToolRow => ({ key: `u:${u.name}`, tool: null, un: u })),
  ];
  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 48, T134): the box at the top of the app filters these rows by name and kind
  const shown = rows.filter((r) => toolMatches(search, r.tool?.name ?? r.un?.name, kindOf(r), r.un?.installed_by));

  const renderPanel = (tool: Tool) => {
    const panel = panels[tool.name];
    const err = rowError[tool.name];
    if (!panel && !err) return null;
    return (
      <tr key={`${tool.name}-panel`} className="border-t border-white/[0.04] bg-white/[0.02]">
        <td colSpan={7} className="px-3 py-2 text-[11.5px]">
          {err && (
            <div role="alert" className="text-rose-300">
              {err}
            </div>
          )}
          {panel?.kind === 'check' && (
            <div className="flex flex-col gap-1">
              <div className="text-slate-400">
                {t('Kiểm {name}: {result}', { name: tool.name, result: panel.result.ok ? t('đạt') : t('không đạt') })}
              </div>
              <ul className="flex flex-col gap-0.5">
                {panel.result.steps.map((s) => (
                  <li key={s.step} className="flex flex-col">
                    <span className={s.ok ? 'text-emerald-400' : 'text-rose-300'}>
                      {s.ok ? '✓' : '✗'} {s.step}
                    </span>
                    {!s.ok && s.fix && <span className="pl-4 text-amber-300">{t('Cách sửa: {fix}', { fix: s.fix })}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {panel?.kind === 'command' && (
            <div className="flex flex-col gap-1">
              <div className="text-slate-400">{panel.result.reason}</div>
              {panel.result.command ? (
                <div className="flex items-center gap-2">
                  <code className="select-text rounded bg-black/40 px-2 py-1 font-mono text-slate-100">{panel.result.command}</code>
                  <button type="button" className={btnCls} onClick={() => void copyText(`cmd:${tool.name}`, panel.result.command ?? '')}>
                    {copied === `cmd:${tool.name}` ? t('Đã chép') : t('Sao chép')}
                  </button>
                </div>
              ) : (
                <div className="text-slate-300">{t('Không có lệnh cho việc này (hành động: {action}).', { action: panel.result.action })}</div>
              )}
              <div className="text-amber-300">{t('Chưa chạy: cần bạn duyệt')}</div>
            </div>
          )}
          {panel && (
            <button type="button" className={`${btnCls} mt-2`} onClick={() => closePanel(tool.name)}>
              {t('Đóng')}
            </button>
          )}
        </td>
      </tr>
    );
  };

  const renderLearn = (u: Unmanaged) => {
    if (learnFor !== u.name) return null;
    const sentence = t('học công cụ {name}', { name: u.name });
    return (
      <tr key={`${u.name}-learn`} className="border-t border-white/[0.04] bg-white/[0.02]">
        <td colSpan={7} className="px-3 py-2 text-[11.5px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-400">{t('Nói với agent của bạn:')}</span>
            <code className="select-text rounded bg-black/40 px-2 py-1 font-mono text-slate-100">{sentence}</code>
            <button type="button" className={btnCls} onClick={() => void copyText(`learn:${u.name}`, sentence)}>
              {copied === `learn:${u.name}` ? t('Đã chép') : t('Sao chép')}
            </button>
            <button type="button" className={btnCls} onClick={() => setLearnFor(null)}>
              {t('Đóng')}
            </button>
          </div>
        </td>
      </tr>
    );
  };

  const columns: Column<ToolRow>[] = [
    {
      id: 'name',
      header: t('Tên'),
      sort: (r) => (r.tool ?? r.un)?.name.toLowerCase(),
      cell: (r) =>
        r.tool ? (
          <div className="align-top font-semibold text-slate-200">
            {r.tool.name}
            {r.tool.problems.length > 0 && (
              <div className="mt-0.5 font-normal text-[10.5px] text-amber-300">
                {r.tool.problems.map((p) => (
                  <div key={p}>{p}</div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <span className="text-slate-200" title={r.un?.where ?? undefined}>{r.un?.name}</span>
        ),
    },
    { id: 'kind', header: t('Loại'), sort: (r) => (r.tool ? kindOf(r) : null), cell: (r) => (r.tool ? KIND_LABEL[r.tool.kind] ?? r.tool.kind : '—') },
    {
      id: 'pinned',
      header: t('Ghim'),
      cell: (r) => (!r.tool ? '—' : r.tool.pinned && r.tool.pinned !== 'unknown' ? <span title={r.tool.pinned}>{shortVersion(r.tool.pinned)}</span> : t('chưa ghim')),
    },
    {
      id: 'actual',
      header: t('Thật'),
      cell: (r) => {
        const v = r.tool ? r.tool.actual : r.un?.version ?? null;
        return v ? <span title={v}>{shortVersion(v)}</span> : '—';
      },
    },
    {
      id: 'by',
      header: t('Cài bằng'),
      sort: (r) => installedByLabel((r.tool ?? r.un) as { installed_by: string; where: string | null }),
      cell: (r) => {
        const x = (r.tool ?? r.un) as { installed_by: string; where: string | null };
        return <span title={x.where ?? undefined}>{installedByLabel(x)}</span>;
      },
    },
    {
      id: 'status',
      header: t('Trạng thái'),
      sort: (r) => (r.tool ? statusView(r.tool.status).label : null),
      cell: (r) => {
        const t = r.tool;
        if (!t) return '—';
        const sv = statusView(t.status);
        const note = ATTENTION[t.status] === true ? t.detail : '';
        return (
          <div title={t.detail}>
            <span className={`inline-flex items-center gap-1.5 text-[11px] ${sv.text}`}>
              <span className={`h-[7px] w-[7px] rounded-full ${sv.dot}`} aria-hidden="true" />
              {sv.label}
            </span>
            {note && <div className="mt-0.5 max-w-[22rem] text-[10.5px] text-slate-500">{note}</div>}
          </div>
        );
      },
    },
    {
      id: 'actions',
      header: t('Việc có thể làm'),
      srOnly: true,
      align: 'right',
      cell: (r) => {
        const tool = r.tool;
        if (!tool) {
          const u = r.un as Unmanaged;
          return (
            <button
              type="button"
              className={btnCls}
              aria-label={t('Soạn lệnh học {name}', { name: u.name })}
              onClick={() => {
                setLearnFor(u.name);
                void copyText(`learn:${u.name}`, t('học công cụ {name}', { name: u.name }));
              }}
            >
              {t('Soạn lệnh học')}
            </button>
          );
        }
        const isBusy = !!busy[tool.name];
        return (
          <span className="whitespace-nowrap">
            <button type="button" className={`${btnCls} mr-1`} disabled={isBusy} aria-label={t('Kiểm {name}', { name: tool.name })} onClick={() => void runCheck(tool.name)}>
              {t('Kiểm')}
            </button>
            <button
              type="button"
              className={`${tool.status === 'missing' || tool.status === 'stale' ? accentBtnCls : btnCls} mr-1`}
              disabled={isBusy}
              aria-label={t('Lệnh {name}', { name: tool.name })}
              onClick={() => void runPropose(tool.name)}
            >
              {tool.status === 'missing' ? t('Lệnh cài') : tool.status === 'stale' ? t('Lệnh nâng cấp') : t('Lệnh')}
            </button>
            {tool.open && (
              <button type="button" className={btnCls} disabled={isBusy} aria-label={t('Mở {name}', { name: tool.name })} onClick={() => openTool(tool)}>
                {t('Mở')}
              </button>
            )}
          </span>
        );
      },
    },
  ];

  return (
    <DataScreen<ToolRow>
      storageKey="tools"
      icon={<Wrench className="h-4 w-4" />}
      title={t('Công cụ')}
      subtitle={
        <>
          {t('mọi thứ bộ não đã học · {n} mục · {u} đã cài chưa có skill · Không nút nào ở đây chạy lệnh: lệnh chỉ hiện ra để bạn chép và tự chạy sau khi duyệt.', { n: tools.length, u: unmanaged.length })}
        </>
      }
      unit={t('công cụ')}
      rows={shown}
      resetKey={search}
      rowKey={(r) => r.key}
      columns={columns}
      chips={CHIPS}
      groupBy={{ key: kindOf }}
      actions={
        <button type="button" className={accentBtnCls} onClick={() => void checkAll()} disabled={!data || checkingAll}>
          {checkingAll ? t('Đang kiểm…') : t('Kiểm tất cả')}
        </button>
      }
      onRefresh={() => void reload()}
      refreshing={loading}
      rowExtra={(r) => (r.tool ? renderPanel(r.tool) : r.un ? renderLearn(r.un) : null)}
      empty={t('Không có công cụ nào trong nhóm này.')}
      overlay={<Waiting cover loading={!data && !loadError} job={t('Đang đọc danh sách công cụ')} />}
      chipNote={
        copyError ? (
          <div role="alert" className="text-xs text-rose-300">
            {copyError}
          </div>
        ) : search.trim() ? (
          <span className="text-xs text-slate-400">{t('Đang lọc theo:')} &quot;<strong className="text-slate-200">{search.trim()}</strong>&quot;</span>
        ) : null
      }
      replaceTable={
        loadError ? (
          <div role="alert" className="m-3 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
            {t('Không tải được danh sách công cụ: {error}', { error: loadError })}
          </div>
        ) : undefined
      }
    />
  );
}
