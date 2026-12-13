// plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 5, approved: APPROVE: build ms-261203-brain-presets); living-docs-exempt — new view, described in docs/features/memory/brain-presets/feature.md
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Puzzle } from 'lucide-react';
import { API_BASE } from '../lib/base';
import { t, tn, getLang } from '../lib/i18n/core.ts';
import { canReplace, exportDest, parseNames } from '../lib/preset-share';
import { featureJobs, featureName, featurePlain } from '../lib/feature-text'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, 52b2): the English words a feature declares are shown on an English page
import { DataScreen, type Column, type ScreenChip } from '../components/ui/data-screen'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91): the one table frame
import { Waiting } from '../components/ui/Loading'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 27, threshold T76)

// The app's own server (lib/base.ts: port 4050, or the one the build names). VITE_MG_API points the screen at another copy (a build under test next to the installed app), the same way ToolsView does.
const BASE: string = API_BASE;

// The shapes `mg features ... --json` and `mg brain ... --json` print. The server only passes them through; this screen only shows them.
type Scope = 'core' | 'preset' | 'user';
type Status = 'draft' | 'measuring' | 'stable' | 'retired';
interface LastEval { ts?: string; mean?: number | null; pass?: boolean; threshold?: number | null; valid?: number; runs?: number; broken?: boolean; error?: string }
interface FeatureRow {
  id: string;
  name: string;
  name_en?: string;
  plain: string;
  plain_en?: string;
  jobs: string[];
  jobs_en?: string[];
  audience: string[];
  layer: 'core' | 'extra';
  scope: Scope;
  status: Status;
  implementation: string;
  unmanaged: boolean;
  presets: string[];
  lastEval: LastEval | null;
}
interface PresetRow { id: string; name: string; loaded: boolean; features: number | null; extends: string[] }
interface BrainStatus { loaded: string[]; enabled: string[]; core: string[]; features: string[]; count: number; stateFile: string | null }
interface Change { applied: boolean; op: string; ids: string[]; added: string[]; removed: string[]; notInstalled: { hooks: string[]; skills: string[]; commands: string[] } }
interface UndoAnswer { applied: boolean; n: number; op: string; ids: string[]; ts: string; backTo: string }
interface EvalPlan { plan: { command: string; cwd: string; runs: number; threshold: { value: number; set_at: string } }; entry: { mean: number | null; ci95?: [number, number] | null; valid: number; runs: number } | null; verdict: 'pass' | 'fail' | null }
interface NotInstalled { hooks: string[]; skills: string[]; commands: string[] }
interface ImportPlan { applied: false; ok: boolean; refused: string[]; preset: { id: string; name: string; description?: string } | null; features: { id: string; name: string; plain: string; replaces: boolean }[]; replaces: string[]; notInstalled: NotInstalled; digest: string | null }
interface ImportDone { applied: true; preset: { id: string; name: string }; features: { id: string }[]; notInstalled: NotInstalled }
interface ImportUndoAnswer { nothing?: string; preset?: string; at?: string; wouldRemove?: number; wouldRestore?: number }
interface ExportDone { shipped: string[]; notShipped: string[] }
/** What a dialog asks for the names that must not leave the machine: `export` goes on to export, `edit` only saves the list. */
interface NamesCard { mode: 'export' | 'edit'; id: string; dest: string; text: string; remember: boolean }
interface FeatureFull extends FeatureRow { provides?: { tools?: string[]; commands?: string[]; hooks?: string[]; skills?: string[] }; files?: string[]; requires?: string[]; file: string | null }

/** Calls the local server; a refusal throws the server's own error text unchanged. */
async function api<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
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
    throw new Error(reason ? reason : t('lỗi {status}', { status: res.status }));
  }
  return data as T;
}

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const btnCls = 'rounded-md border border-white/10 bg-transparent px-2 py-0.5 text-[11px] text-slate-300 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed';
const accentBtnCls = 'rounded-md border border-sky-400 bg-transparent px-2 py-0.5 text-[11px] text-sky-400 hover:bg-sky-400/10 disabled:opacity-40 disabled:cursor-not-allowed';
const chipCls = (on: boolean) => `rounded-full border px-2.5 py-0.5 text-[11px] ${on ? 'border-sky-400 text-sky-400' : 'border-white/10 text-slate-300 hover:bg-white/5'}`;
const inputCls = 'w-full rounded-md border border-white/10 bg-transparent px-2 py-1 text-[12px] text-slate-200 placeholder:text-slate-600';

const SCOPE_LABEL: Record<Scope, string> = { core: t('Lõi'), preset: 'Preset', user: t('Của bạn') };
const STATUS_LABEL: Record<Status, { label: string; text: string }> = {
  draft: { label: t('Nháp'), text: 'text-slate-400' },
  measuring: { label: t('Đang đo'), text: 'text-amber-400' },
  stable: { label: t('Ổn định'), text: 'text-emerald-400' },
  retired: { label: t('Đã ngừng'), text: 'text-red-400' },
};

/** The last measurement as three cells: when, the result, and the threshold it was held to. */
function evalCells(e: LastEval | null): { when: string; result: { label: string; cls: string }; threshold: string } {
  if (!e) return { when: '—', result: { label: t('chưa đo'), cls: 'text-slate-500' }, threshold: '—' };
  if (e.broken) return { when: '—', result: { label: t('sổ đo hỏng'), cls: 'text-red-400' }, threshold: '—' };
  const mean = e.mean === null || e.mean === undefined ? '' : ` (${e.mean.toFixed(3)})`;
  return {
    when: e.ts ? e.ts.slice(0, 10) : '—',
    result: e.pass ? { label: t('Đạt{mean}', { mean }), cls: 'text-emerald-400' } : { label: t('Không đạt{mean}', { mean }), cls: 'text-red-400' },
    threshold: e.threshold === null || e.threshold === undefined ? '—' : String(e.threshold),
  };
}

interface FeaturesViewProps {
  /** The app has the buttons that import and export a preset (`preset-share` part of `/api/capabilities`). */
  share?: boolean;
  /** The app has the measurement of a feature (`measure` part): it runs a command the feature declares. A feature may have come from a folder somebody shared, so an app without the part has no button for it (and the server has no route). */
  measure?: boolean;
  /** The text of the box at the top of the app: it filters this table (plan Phase 48, T134). */
  search?: string;
}

export function FeaturesView({ share = false, measure = false, search = '' }: FeaturesViewProps = {}) {
  const [rows, setRows] = useState<FeatureRow[]>([]);
  const [presets, setPresets] = useState<PresetRow[]>([]);
  const [brain, setBrain] = useState<BrainStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [field, setField] = useState('');
  const [scope, setScope] = useState<Scope | ''>('');
  const query = search; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 48, T134): the box at the top of the app is the filter; this page has none of its own
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<FeatureFull | null>(null);
  const [evalPlan, setEvalPlan] = useState<EvalPlan | null>(null);
  const [evalResult, setEvalResult] = useState<EvalPlan | null>(null);
  const [change, setChange] = useState<Change | null>(null);
  const [undo, setUndo] = useState<UndoAnswer | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({ id: '', name: '', plain: '', jobs: '', audience: ['everyone'] as string[] });
  const [problems, setProblems] = useState<{ path?: string; error: string }[]>([]);
  const [sharePlan, setSharePlan] = useState<{ folder: string; replace: boolean; plan: ImportPlan } | null>(null);
  const [imported, setImported] = useState<{ id: string; name: string; own: number; undo: ImportUndoAnswer | null } | null>(null);
  const [exported, setExported] = useState<{ dest: string; shipped: number; described: number; blocked: number } | null>(null);
  const [namesCard, setNamesCard] = useState<NamesCard | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [r, p, b] = await Promise.all([api<{ features: FeatureRow[]; problems: { path?: string; error: string }[] }>('GET', '/api/features'), api<{ presets: PresetRow[] }>('GET', '/api/brain-presets'), api<BrainStatus>('GET', '/api/brain-presets/status')]);
      setProblems(r.problems ?? []);
      setRows(r.features);
      setPresets(p.presets);
      setBrain(b);
      setLoadError(null);
    } catch (err) {
      setLoadError(errText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const fields = useMemo(() => [...new Set(rows.flatMap((r) => r.audience))].sort(), [rows]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => (!field || r.audience.includes(field)) && (!scope || r.scope === scope)
      && (!q || r.id.includes(q) || featureName(r).toLowerCase().includes(q) || featurePlain(r).toLowerCase().includes(q)));
  }, [rows, field, scope, query]);

  /** Runs one action: the busy flag, the error line and the message are the same for every button. */
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const openRow = (id: string) => {
    setEvalPlan(null);
    setEvalResult(null);
    if (open === id) {
      setOpen(null);
      setDetail(null);
      return;
    }
    setOpen(id);
    setDetail(null);
    void act(async () => setDetail(await api<FeatureFull>('GET', `/api/features/${id}`)));
  };

  const showEvalPlan = (id: string) => act(async () => {
    setEvalResult(null);
    setEvalPlan(await api<EvalPlan>('POST', `/api/features/${id}/eval`));
  });
  const runEval = (id: string) => act(async () => {
    const answer = await api<EvalPlan>('POST', `/api/features/${id}/eval?run=1`);
    setEvalResult(answer);
    setEvalPlan(null);
    await reload();
  });

  const planPreset = (op: 'add' | 'remove', id: string) => act(async () => {
    setNotice(null);
    setUndo(null);
    setChange(await api<Change>('POST', `/api/brain-presets/${op}/${id}`));
  });
  const applyPreset = () => act(async () => {
    if (!change) return;
    const done = await api<Change>('POST', `/api/brain-presets/${change.op}/${change.ids[0]}?apply=1`);
    setChange(null);
    const vars = { ids: done.ids.join(', '), on: done.added.length, off: done.removed.length };
    setNotice(done.op === 'add' ? t('Đã nạp {ids}: {on} chức năng bật, {off} tắt.', vars) : t('Đã gỡ {ids}: {on} chức năng bật, {off} tắt.', vars));
    await reload();
  });
  const planUndo = () => act(async () => {
    setNotice(null);
    setChange(null);
    setUndo(await api<UndoAnswer>('POST', '/api/brain-presets/undo'));
  });
  const applyUndo = () => act(async () => {
    await api<UndoAnswer>('POST', '/api/brain-presets/undo?apply=1');
    setUndo(null);
    setNotice(t('Đã hoàn tác thay đổi gần nhất.'));
    await reload();
  });

  /** The folder dialog of the app; null when the person cancelled. */
  const pickFolder = async (purpose: 'import' | 'export') => {
    const picked = await api<{ path?: string; cancelled?: boolean }>('POST', `/api/setup/choose-folder?for=${purpose}&lang=${getLang()}`);
    return picked.path && !picked.cancelled ? picked.path : null;
  };
  const clearShare = () => {
    setNotice(null);
    setChange(null);
    setUndo(null);
    setSharePlan(null);
    setImported(null);
    setExported(null);
  };
  const previewImport = (folder: string, replace: boolean) => act(async () => {
    setSharePlan({ folder, replace, plan: await api<ImportPlan>('POST', '/api/brain-presets/import/preview', { folder, replace }) });
  });
  const startImport = () => act(async () => {
    clearShare();
    const folder = await pickFolder('import');
    if (folder) setSharePlan({ folder, replace: false, plan: await api<ImportPlan>('POST', '/api/brain-presets/import/preview', { folder, replace: false }) });
  });
  const applyImport = () => act(async () => {
    if (!sharePlan?.plan.digest) return;
    const done = await api<ImportDone>('POST', '/api/brain-presets/import/apply', { folder: sharePlan.folder, replace: sharePlan.replace, digest: sharePlan.plan.digest });
    setSharePlan(null);
    setImported({ id: done.preset.id, name: done.preset.name, own: done.features.length, undo: null });
    await reload();
  });
  const planImportUndo = () => act(async () => {
    const answer = await api<ImportUndoAnswer>('POST', '/api/brain-presets/import/undo');
    setImported((i) => (i ? { ...i, undo: answer } : i));
  });
  const applyImportUndo = () => act(async () => {
    await api<ImportUndoAnswer>('POST', '/api/brain-presets/import/undo?apply=1');
    setImported(null);
    setNotice(t('Đã hoàn tác lần nhập gần nhất.'));
    await reload();
  });

  const runExport = async (id: string, dest: string, extra: { deny_names?: string[]; allow_empty_deny?: boolean }, blocked: number) => {
    const done = await api<ExportDone>('POST', '/api/brain-presets/export', { id, to: dest, ...extra });
    setNamesCard(null);
    setExported({ dest, shipped: done.shipped.length, described: done.notShipped.length, blocked });
  };
  /** Pick the folder, then ask for the names once: a list saved before is used without a question. */
  const startExport = (id: string) => act(async () => {
    clearShare();
    const chosen = await pickFolder('export');
    if (!chosen) return;
    const dest = exportDest(chosen, id);
    const saved = await api<{ names: string[] }>('GET', '/api/brain-presets/deny-names');
    if (saved.names.length > 0) await runExport(id, dest, {}, saved.names.length);
    else setNamesCard({ mode: 'export', id, dest, text: '', remember: true });
  });
  const editNames = () => act(async () => {
    const saved = await api<{ names: string[] }>('GET', '/api/brain-presets/deny-names');
    setNamesCard({ mode: 'edit', id: '', dest: '', text: saved.names.join('\n'), remember: true });
  });
  const submitNames = (noNames: boolean) => act(async () => {
    if (!namesCard) return;
    const { names, error } = parseNames(namesCard.text);
    if (error) throw new Error(error);
    if (namesCard.mode === 'edit') {
      await api('POST', '/api/brain-presets/deny-names', { names });
      setNamesCard(null);
      setNotice(names.length ? t('Đã lưu {n} tên cần chặn khi xuất.', { n: names.length }) : t('Đã xóa danh sách tên cần chặn.'));
      return;
    }
    if (noNames) return runExport(namesCard.id, namesCard.dest, { allow_empty_deny: true }, 0);
    if (namesCard.remember) {
      await api('POST', '/api/brain-presets/deny-names', { names });
      return runExport(namesCard.id, namesCard.dest, {}, names.length);
    }
    return runExport(namesCard.id, namesCard.dest, { deny_names: names }, names.length);
  });

  const submitForm = () => act(async () => {
    setFormError(null);
    const jobs = form.jobs.split('\n').map((s) => s.trim()).filter(Boolean);
    try {
      await api('POST', `/api/features/${form.id.trim()}/scaffold`, { name: form.name.trim() || undefined, plain: form.plain.trim() || undefined, jobs: jobs.length ? jobs : undefined, audience: form.audience.length ? form.audience : undefined });
    } catch (err) {
      setFormError(errText(err)); // shown next to the form, where the person is looking
      return;
    }
    setNotice(t('Đã khai báo chức năng "{id}" (của bạn, nháp). Sửa tệp feature.yaml để thêm chi tiết.', { id: form.id.trim() }));
    setForm({ id: '', name: '', plain: '', jobs: '', audience: ['everyone'] });
    await reload();
  });

  const toggleAudience = (a: string) => setForm((f) => ({ ...f, audience: f.audience.includes(a) ? f.audience.filter((x) => x !== a) : [...f.audience, a] }));

  const noInstaller = (c: { notInstalled: NotInstalled }) => ['hooks', 'skills', 'commands'].flatMap((k) => (c.notInstalled[k as keyof NotInstalled].length ? [`${k}: ${c.notInstalled[k as keyof NotInstalled].join(', ')}`] : []));

  /** The columns of the one table frame; the three measurement columns exist only when the app has the measurement. */
  const columns = useMemo<Column<FeatureRow>[]>(() => {
    const base: Column<FeatureRow>[] = [
      { id: 'name', header: t('Chức năng'), sort: (r) => featureName(r), cell: (r) => <div data-testid={`feature-${r.id}`}><div>{featureName(r)}</div><div className="text-[10px] font-normal text-slate-500">{r.id}</div></div> },
      { id: 'scope', header: t('Phạm vi'), sort: (r) => SCOPE_LABEL[r.scope], cell: (r) => SCOPE_LABEL[r.scope] },
      { id: 'status', header: t('Trạng thái'), sort: (r) => STATUS_LABEL[r.status].label, cell: (r) => <span className={STATUS_LABEL[r.status].text}>{STATUS_LABEL[r.status].label}</span> },
      { id: 'audience', header: t('Dành cho'), sort: (r) => r.audience.join(', '), cell: (r) => <span className="text-slate-400">{r.audience.join(', ') || '—'}</span> },
    ];
    if (!measure) return base;
    return [
      ...base,
      { id: 'when', header: t('Đo lần cuối'), sort: (r) => (evalCells(r.lastEval).when === '—' ? null : evalCells(r.lastEval).when), cell: (r) => <span className="text-slate-400">{evalCells(r.lastEval).when}</span> },
      { id: 'result', header: t('Kết quả'), sort: (r) => evalCells(r.lastEval).result.label, cell: (r) => { const c = evalCells(r.lastEval); return <span className={c.result.cls}>{c.result.label}</span>; } },
      { id: 'threshold', header: t('Ngưỡng'), sort: (r) => r.lastEval?.threshold ?? null, cell: (r) => <span className="text-slate-400">{evalCells(r.lastEval).threshold}</span> },
    ];
  }, [measure]);
  const chips = useMemo<ScreenChip<FeatureRow>[]>(() => [
    { id: 'all', label: t('Tất cả'), tone: 'sky', keep: () => true },
    { id: 'stable', label: t('Ổn định'), tone: 'emerald', keep: (r) => r.status === 'stable' },
    { id: 'measuring', label: t('Đang đo'), tone: 'amber', keep: (r) => r.status === 'measuring' },
    { id: 'draft', label: t('Nháp'), tone: 'slate', keep: (r) => r.status === 'draft' },
    { id: 'retired', label: t('Đã ngừng'), tone: 'rose', keep: (r) => r.status === 'retired' },
  ], []);

  /** The opened feature: what it is for, its detail, and the measurement buttons, in a row under it. */
  const rowExtra = (r: FeatureRow) => open !== r.id ? null : (
    <tr className="border-b border-white/10"><td colSpan={columns.length} className="bg-white/5 p-3 text-left text-xs">
      <div className="text-slate-300">{featurePlain(r)}</div>
      {r.jobs.length > 0 && <ul className="mt-1 list-disc pl-5 text-slate-400">{featureJobs(r).map((j) => <li key={j}>{j}</li>)}</ul>}
      <div className="mt-1 text-[11px] text-slate-500">{t('Lớp: {layer}; preset: {presets}; cách làm: {how}', { layer: r.layer === 'core' ? t('lõi (luôn bật)') : t('thêm'), presets: r.layer === 'core' ? t('luôn bật') : r.presets.join(', ') || t('chưa thuộc preset nào'), how: r.implementation })}</div>
      {detail && detail.id === r.id && (
        <div className="mt-1 text-[11px] text-slate-500">
          {detail.requires && detail.requires.length > 0 && <div>{t('Cần: {list}', { list: detail.requires.join(', ') })}</div>}
          {detail.provides?.tools && detail.provides.tools.length > 0 && <div>{t('Công cụ: {list}', { list: detail.provides.tools.join(', ') })}</div>}
          <div>{t('Khai báo ở: {file}', { file: detail.file ?? t('(chưa khai báo)') })}</div>
        </div>
      )}
      {measure && <div className="mt-2 flex items-center gap-2">
        <button className={btnCls} disabled={busy} onClick={() => void showEvalPlan(r.id)}>{t('Xem lệnh đo')}</button>
      </div>}
      {measure && evalPlan && (
        <div className="mt-2 rounded-md border border-amber-400/40 p-2 text-[12px]" data-testid="eval-plan">
          <div>{t('Sẽ chạy {runs} lần trong', { runs: evalPlan.plan.runs })} <code>{evalPlan.plan.cwd}</code>:</div>
          <pre className="my-1 whitespace-pre-wrap text-slate-300">{evalPlan.plan.command}</pre>
          <div className="text-slate-400">{t('Ngưỡng {value} (đặt {set_at}); trung bình thấp hơn ngưỡng là không đạt.', { value: evalPlan.plan.threshold.value, set_at: evalPlan.plan.threshold.set_at })}</div>
          <div className="mt-2 flex gap-2"><button className={accentBtnCls} disabled={busy} onClick={() => void runEval(r.id)}>{t('Chạy đo')}</button><button className={btnCls} onClick={() => setEvalPlan(null)}>{t('Bỏ')}</button></div>
        </div>
      )}
      {measure && evalResult && evalResult.entry && (
        <div className={`mt-2 text-[12px] ${evalResult.verdict === 'pass' ? 'text-emerald-400' : 'text-red-400'}`} data-testid="eval-result">
          {t('{verdict}: trung bình {mean}', { verdict: evalResult.verdict === 'pass' ? t('Đạt') : t('Không đạt'), mean: evalResult.entry.mean === null ? '—' : evalResult.entry.mean.toFixed(4) })}
          {evalResult.entry.ci95 ? t(' (95%: {lo} đến {hi})', { lo: evalResult.entry.ci95[0].toFixed(4), hi: evalResult.entry.ci95[1].toFixed(4) }) : ''}{t(', {valid}/{runs} lần hợp lệ; đã ghi vào sổ đo.', { valid: evalResult.entry.valid, runs: evalResult.entry.runs })}
        </div>
      )}
    </td></tr>
  );

  return (
    <div className="relative flex h-full w-full flex-col gap-2 overflow-hidden p-3 text-slate-200" data-testid="features-view">

      {loadError && <div className="rounded-md border border-red-400/40 p-2 text-[12px] text-red-400" role="alert">{loadError}</div>}
      {actionError && <div className="rounded-md border border-red-400/40 p-2 text-[12px] text-red-400" role="alert">{actionError}</div>}
      {notice && <div className="rounded-md border border-emerald-400/40 p-2 text-[12px] text-emerald-400">{notice}</div>}
      {problems.length > 0 && (
        <details className="rounded-md border border-amber-400/40 p-2 text-[12px] text-amber-400" data-testid="feature-problems">
          <summary className="cursor-pointer">{tn(problems.length, '{n} khai báo chức năng hay preset bị từ chối (không được đọc)', '{n} feature or preset declaration was refused (not read)', '{n} feature or preset declarations were refused (not read)')}</summary>
          <ul className="mt-1 list-disc pl-5 text-slate-300">{problems.map((p, i) => <li key={i}>{p.path ? `${p.path}: ` : ''}{p.error}</li>)}</ul>
        </details>
      )}
      {exported && (
        <div className="rounded-md border border-emerald-400/40 p-2 text-[12px] text-emerald-400" data-testid="export-done">
          {t('Đã xuất {n} tệp vào {dest}', { n: exported.shipped, dest: exported.dest })}{exported.described > 0 ? t('; {n} chức năng chỉ có mô tả (xem NOT-SHIPPED.md)', { n: exported.described }) : ''}. {exported.blocked > 0 ? t('Đã chặn {n} tên đã lưu.', { n: exported.blocked }) : t('Không chặn tên nào.')}
          <button className={`${btnCls} ml-2`} onClick={() => void editNames()} disabled={busy}>{t('Sửa danh sách tên chặn')}</button>
        </div>
      )}
      {namesCard && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-slate-950/70" role="dialog" aria-modal="true" aria-label={t('Tên cần chặn khi xuất')}>
          <div className="w-[520px] rounded-lg border border-white/10 bg-[#090d16] p-4 text-[12px] shadow-2xl">
            {namesCard.mode === 'export' ? <div className="text-[13px] font-semibold">{t('Trước khi xuất "{id}" vào', { id: namesCard.id })} <span className="font-mono">{namesCard.dest}</span></div> : <div className="text-[13px] font-semibold">{t('Tên không được lọt ra khi xuất')}</div>}
            <div className="my-1 text-slate-400">{t('Có tên người, cửa hàng hay công ty nào không được lọt ra ngoài không? Máy sẽ từ chối xuất nếu một tệp có tên đó. Đường dẫn thư mục nhà và khóa, mật khẩu luôn bị chặn.')}</div>
            <textarea className={`${inputCls} min-h-[70px]`} aria-label={t('Tên cần chặn, mỗi dòng một tên')} placeholder={t('Mỗi dòng một tên\nvd: Tiệm Hoa Hồng')} value={namesCard.text} onChange={(e) => setNamesCard({ ...namesCard, text: e.target.value })} />
            {namesCard.mode === 'export' && (
              <label className="my-2 flex items-center gap-2 text-slate-300"><input type="checkbox" checked={namesCard.remember} onChange={(e) => setNamesCard({ ...namesCard, remember: e.target.checked })} />{t('Nhớ danh sách này cho các lần xuất sau (lần sau không hỏi nữa)')}</label>
            )}
            {actionError && <div className="my-2 text-red-400" role="alert">{actionError}</div>}
            <div className="mt-2 flex gap-2">
              {namesCard.mode === 'export'
                ? <><button className={accentBtnCls} disabled={busy || parseNames(namesCard.text).names.length === 0} onClick={() => void submitNames(false)}>{t('Xuất')}</button><button className={btnCls} disabled={busy} onClick={() => void submitNames(true)}>{t('Tôi không có tên nào')}</button></>
                : <button className={accentBtnCls} disabled={busy} onClick={() => void submitNames(false)}>{t('Lưu')}</button>}
              <button className={btnCls} onClick={() => { setNamesCard(null); setActionError(null); }}>{t('Bỏ')}</button>
            </div>
          </div>
        </div>
      )}

      {/* plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91): the panel is closed by default so it takes no permanent height */}
      <details aria-label="Preset" className="shrink-0 rounded-md border border-white/10">
        <summary className="cursor-pointer px-3 py-1.5 text-[12px] font-semibold">Preset <span className="font-normal text-slate-500">{t('(bộ chức năng; nạp nhiều cái cùng lúc)')}</span></summary>
        <div className="max-h-[40vh] overflow-y-auto p-3 pt-1">
        <div className="mb-2 flex items-center gap-2 text-[12px]">
          {share && <button className={`${accentBtnCls} ml-auto`} onClick={() => void startImport()} disabled={busy}>{t('Nhập preset…')}</button>}
          <button className={`${btnCls} ${share ? '' : 'ml-auto'}`} onClick={() => void planUndo()} disabled={busy}>{t('Hoàn tác thay đổi gần nhất')}</button>
        </div>
        <div className="flex flex-wrap gap-2">
          {presets.map((p) => (
            <div key={p.id} className="flex items-center gap-2 rounded-md border border-white/10 px-2 py-1 text-[11px]">
              <span className={p.loaded ? 'text-sky-400' : 'text-slate-300'} title={p.name}>{p.loaded ? '● ' : ''}{p.id}</span>
              <span className="text-slate-500">{tn(p.features ?? 2, '{n} chức năng', '{n} feature', '{n} features', { n: p.features ?? '?' })}</span>
              <button className={p.loaded ? btnCls : accentBtnCls} disabled={busy} onClick={() => void planPreset(p.loaded ? 'remove' : 'add', p.id)}>{p.loaded ? t('Gỡ') : t('Nạp')}</button>
              {share && <button className={btnCls} disabled={busy} onClick={() => void startExport(p.id)}>{t('Xuất…')}</button>}
            </div>
          ))}
          {share && presets.length > 0 && <button className={`${btnCls} self-center`} disabled={busy} onClick={() => void editNames()}>{t('Tên cần chặn khi xuất…')}</button>}
        </div>
        {share && presets.length === 0 && <div className="text-[12px] text-slate-500">{t('Chưa có preset nào. Bấm "Nhập preset…" để nhận bộ chức năng người khác đã chia sẻ cho bạn.')}</div>}
        {sharePlan && (
          <div className="mt-3 rounded-md border border-amber-400/40 p-2 text-[12px]" data-testid="import-plan">
            {sharePlan.plan.ok && sharePlan.plan.preset ? (
              <>
                <div className="font-semibold">{t('Xem trước (chưa ghi gì): nhập preset "{name}"', { name: sharePlan.plan.preset.name })}</div>
                {sharePlan.plan.preset.description && <div className="text-slate-400">{sharePlan.plan.preset.description}</div>}
                <div className="font-mono text-[11px] text-slate-500">{t('Thư mục: {folder}', { folder: sharePlan.folder })}</div>
                <div className="mt-2 text-slate-300">{tn(sharePlan.plan.features.length, 'Sẽ thêm {n} chức năng của bạn', 'Will add {n} feature of yours', 'Will add {n} features of yours')}{sharePlan.plan.features.length ? ':' : t(' (preset này chỉ gom các chức năng đã có).')}</div>
                {sharePlan.plan.features.map((f) => <div key={f.id} className="text-slate-300">{f.name} <span className="font-mono text-[10px] text-slate-500">{f.id}</span>{f.replaces ? <span className="text-amber-400"> {t('thay cái bạn đang có')}</span> : null}</div>)}
                {noInstaller(sharePlan.plan).length > 0 && <div className="mt-1 text-amber-400">{t('Chưa cài: {list}', { list: noInstaller(sharePlan.plan).join('; ') })}</div>}
                <div className="mt-1 text-slate-400">{t('Nhập chỉ chép khai báo và tệp như dữ liệu, không chạy và không cài gì. Nhập xong preset chưa được bật; bạn bấm Nạp.')}</div>
                <div className="mt-2 flex gap-2"><button className={accentBtnCls} disabled={busy} onClick={() => void applyImport()}>{t('Nhập')}</button><button className={btnCls} onClick={() => setSharePlan(null)}>{t('Bỏ')}</button></div>
              </>
            ) : (
              <>
                <div className="font-semibold">{t('Không nhập được thư mục này (chưa ghi gì):')}</div>
                <ul className="list-disc pl-5 text-slate-300">{sharePlan.plan.refused.map((r, i) => <li key={i}>{r}</li>)}</ul>
                <div className="mt-2 flex gap-2">
                  {canReplace(sharePlan.plan.refused) && !sharePlan.replace && <button className={accentBtnCls} disabled={busy} onClick={() => void previewImport(sharePlan.folder, true)}>{t('Thay cái bạn đã có')}</button>}
                  <button className={btnCls} onClick={() => setSharePlan(null)}>{t('Đóng')}</button>
                </div>
              </>
            )}
          </div>
        )}
        {imported && (
          <div className="mt-3 rounded-md border border-emerald-400/40 p-2 text-[12px] text-emerald-400" data-testid="import-done">
            <div>{t('Đã nhập preset "{name}" ({own} chức năng của bạn). Preset chưa được bật.', { name: imported.name, own: imported.own })}</div>
            {imported.undo ? (
              <div className="mt-2 text-slate-300">
                {imported.undo.nothing ? imported.undo.nothing : t('Hoàn tác sẽ gỡ {remove} tệp và trả lại {restore} tệp.', { remove: imported.undo.wouldRemove ?? 0, restore: imported.undo.wouldRestore ?? 0 })}
                <div className="mt-2 flex gap-2">{!imported.undo.nothing && <button className={accentBtnCls} disabled={busy} onClick={() => void applyImportUndo()}>{t('Xác nhận')}</button>}<button className={btnCls} onClick={() => setImported({ ...imported, undo: null })}>{t('Bỏ')}</button></div>
              </div>
            ) : (
              <div className="mt-2 flex gap-2"><button className={accentBtnCls} disabled={busy} onClick={() => { const id = imported.id; setImported(null); void planPreset('add', id); }}>{t('Nạp ngay')}</button><button className={btnCls} disabled={busy} onClick={() => void planImportUndo()}>{t('Hoàn tác nhập')}</button><button className={btnCls} onClick={() => setImported(null)}>{t('Đóng')}</button></div>
            )}
          </div>
        )}
        {change && (
          <div className="mt-3 rounded-md border border-amber-400/40 p-2 text-[12px]" data-testid="preset-plan">
            <div className="font-semibold">{change.op === 'add' ? t('Xem trước (chưa ghi gì): nạp {ids}', { ids: change.ids.join(', ') }) : t('Xem trước (chưa ghi gì): gỡ {ids}', { ids: change.ids.join(', ') })}</div>
            <div className="text-slate-300">{t('Bật thêm {on}, tắt {off}.', { on: change.added.length, off: change.removed.length })}</div>
            {change.added.length > 0 && <div className="text-slate-400">{t('Bật: {list}', { list: change.added.join(', ') })}</div>}
            {change.removed.length > 0 && <div className="text-slate-400">{t('Tắt: {list}', { list: change.removed.join(', ') })}</div>}
            {noInstaller(change).length > 0 && <div className="text-amber-400">{t('Các chức năng này nêu tên hook, skill, lệnh nhưng chưa có bộ cài nên chưa được cài: {list}', { list: noInstaller(change).join('; ') })}</div>}
            <div className="mt-2 flex gap-2"><button className={accentBtnCls} disabled={busy} onClick={() => void applyPreset()}>{t('Xác nhận')}</button><button className={btnCls} onClick={() => setChange(null)}>{t('Bỏ')}</button></div>
          </div>
        )}
        {undo && (
          <div className="mt-3 rounded-md border border-amber-400/40 p-2 text-[12px]" data-testid="undo-plan">
            <div>{t('Hoàn tác thay đổi số {n} ({op} {ids}, {date}): về {to}.', { n: undo.n, op: undo.op, ids: undo.ids.join(', '), date: undo.ts.slice(0, 10), to: undo.backTo === 'none' ? t('chưa có trạng thái') : t('trạng thái trước đó') })}</div>
            <div className="mt-2 flex gap-2"><button className={accentBtnCls} disabled={busy} onClick={() => void applyUndo()}>{t('Xác nhận')}</button><button className={btnCls} onClick={() => setUndo(null)}>{t('Bỏ')}</button></div>
          </div>
        )}
        </div>
      </details>

      {/* plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91): the one table frame fills the rest of the page; the search text, the field and the scope stay as one slim row above it */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 text-[11px]">
        {query.trim() && <span className="text-slate-400">{t('Đang lọc theo:')} &quot;<strong className="text-slate-200">{query.trim()}</strong>&quot;</span>}
        <span className="text-slate-500">{t('Lĩnh vực')}</span>
        <button className={chipCls(field === '')} onClick={() => setField('')}>{t('Tất cả')}</button>
        {fields.map((f) => <button key={f} className={chipCls(field === f)} onClick={() => setField(field === f ? '' : f)}>{f}</button>)}
        <span className="ml-2 text-slate-500">{t('Phạm vi')}</span>
        {(['core', 'preset', 'user'] as Scope[]).map((s) => <button key={s} className={chipCls(scope === s)} onClick={() => setScope(scope === s ? '' : s)}>{SCOPE_LABEL[s]}</button>)}
        <span className="ml-auto text-slate-500">{shown.length} / {rows.length}</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-white/10">
        <DataScreen
          storageKey="features"
          icon={<Puzzle className="h-4 w-4" />}
          title={t('Chức năng')}
          subtitle={brain ? t('{count} chức năng đang bật ({core} lõi{presets})', { count: brain.count, core: brain.core.length, presets: brain.loaded.length ? `, preset: ${brain.loaded.join(', ')}` : t(', chưa nạp preset') }) : undefined}
          unit={t('chức năng')}
          rows={shown}
          rowKey={(r) => r.id}
          columns={columns}
          chips={chips}
          resetKey={`${query}|${field}|${scope}`}
          groupBy={{ key: (r) => SCOPE_LABEL[r.scope] }}
          onRefresh={() => { if (!busy) void reload(); }}
          refreshing={loading}
          onRowClick={(r) => openRow(r.id)}
          selectedKey={open}
          rowExtra={rowExtra}
          empty={t('Không có chức năng nào khớp bộ lọc.')}
          overlay={<Waiting cover loading={loading && rows.length === 0} job={t('Đang đọc các chức năng')} />}
        />
      </div>

      {/* plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91): the form is closed by default so it takes no permanent height */}
      <details aria-label={t('Khai báo chức năng mới')} className="shrink-0 rounded-md border border-white/10">
        <summary className="cursor-pointer px-3 py-1.5 text-[12px] font-semibold">{t('Khai báo chức năng của bạn')} <span className="font-normal text-slate-500">{t('(ghi vào thư mục cấu hình của bạn, không vào repo)')}</span></summary>
        <div className="max-h-[40vh] overflow-y-auto p-3 pt-1">
        <div className="grid grid-cols-2 gap-2">
          <input className={inputCls} placeholder={t('mã (chữ thường, số, gạch ngang; vd: viec-cua-toi)')} value={form.id} onChange={(e) => setForm({ ...form, id: e.target.value })} aria-label={t('Mã chức năng')} />
          <input className={inputCls} placeholder={t('Tên dễ hiểu')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-label={t('Tên chức năng')} />
          <input className={`${inputCls} col-span-2`} placeholder={t('Một câu nói nó giúp người dùng việc gì')} value={form.plain} onChange={(e) => setForm({ ...form, plain: e.target.value })} aria-label={t('Mô tả')} />
          <textarea className={`${inputCls} col-span-2`} rows={2} placeholder={t('Các việc nó làm, mỗi dòng một việc')} value={form.jobs} onChange={(e) => setForm({ ...form, jobs: e.target.value })} aria-label={t('Các việc')} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
          <span className="text-slate-500">{t('Dành cho')}</span>
          {[...new Set(['everyone', ...fields])].map((a) => <button key={a} type="button" className={chipCls(form.audience.includes(a))} onClick={() => toggleAudience(a)}>{a}</button>)}
          <button className={`${accentBtnCls} ml-auto`} disabled={busy || form.id.trim() === ''} onClick={() => void submitForm()}>{t('Khai báo')}</button>
        </div>
        {formError && <div className="mt-2 rounded-md border border-red-400/40 p-2 text-[12px] text-red-400" role="alert">{formError}</div>}
        </div>
      </details>
    </div>
  );
}
