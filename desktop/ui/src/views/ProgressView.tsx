// plan-exempt — plans/261210-progress-screen/plan.md (Phase 2 and Phase 3); living-docs-exempt — screen of the engine app, described in the plan and in docs/features/memory/memory-core/feature.md
// The progress screen: the projects of `mg progress list --json` (the server passes the answer of `mg` through), what needs a look first at the top, and two forms: one line for a project, and a folder to watch.
// A write always names its vault (`chooseVault`): a project that already lives in one is written there, a new project in the vault the person picked, and nothing is picked for them. The words, the order and
// the bodies of the calls come from lib/progress.ts, which a test checks; the server checks the same rules again.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { callApi } from '../lib/api';
import { t } from '../lib/i18n/core.ts';
import { TITLES } from '../lib/nav';
import { Waiting } from '../components/ui/Loading';
import { Badge, type BadgeTone } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Select } from '../components/ui/select';
import { AgentWriteCard } from '../components/AgentWriteCard';
import {
  MAX_TEXT,
  STATUSES,
  activityLine,
  addBody,
  addError,
  ageLine,
  chooseVault,
  conflictNotice,
  lookAlikeError,
  orderRows,
  statusLabel,
  unwatchBody,
  watchBody,
  watchError,
  type ProgressRow,
  type ProgressVault,
} from '../lib/progress';

const TONES: Record<string, BadgeTone> = { blocked: 'danger', 'in-progress': 'accent', planned: 'info', done: 'success', note: 'neutral' };
const panel = 'rounded-md border border-white/10 bg-white/[0.03] p-4';
const labelClass = 'flex min-w-0 flex-col gap-1 text-[11px] text-slate-400';

type Notice = { ok: boolean; text: string } | null;

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function ProjectCard({ row, onUnwatch }: { row: ProgressRow; onUnwatch: (row: ProgressRow) => void }) {
  const age = ageLine(row);
  const changed = activityLine(row);
  return (
    <li className="rounded-md border border-white/10 bg-white/[0.03] p-4" data-project={row.project}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-slate-100">{row.project}</h3>
        {row.last ? <Badge tone={TONES[row.last.status] ?? 'neutral'}>{statusLabel(row.last.status)}</Badge> : <Badge tone="neutral">{t('Chưa có dòng nào')}</Badge>}
        {row.stale && row.last && <Badge tone="warning">{t('Quá hạn')}</Badge>}
        {row.vault && <span className="text-[11px] text-slate-500">{t('kho {vault}', { vault: row.vault })}</span>}
        {row.activity?.folder && (
          <Button variant="ghost" size="xs" className="ml-auto" onClick={() => onUnwatch(row)}>
            {t('Bỏ theo dõi')}
          </Button>
        )}
      </div>
      {row.last ? (
        <>
          <p className="mt-2 break-words text-[13px] leading-relaxed text-slate-200">{row.last.text}</p>
          <p className="mt-1 text-[11px] text-slate-500">
            {row.last.at}
            {age ? ` · ${age}` : ''}
          </p>
        </>
      ) : (
        row.activity?.folder && <p className="mt-2 break-all text-[12px] text-slate-400">{t('Đang theo dõi thư mục {folder}', { folder: row.activity.folder })}</p>
      )}
      {changed && <p className="mt-1 text-[12px] text-amber-400">{changed}</p>}
    </li>
  );
}

/** The vault of a form: the one that holds the project when it exists, else a choice the person makes. Nothing is chosen for them. */
function VaultChoice({ project, rows, vaults, picked, onPick }: { project: string; rows: ProgressRow[]; vaults: ProgressVault[]; picked: string | null; onPick: (name: string | null) => void }) {
  const holder = chooseVault(project, rows, vaults, null);
  if (holder) return <p className="text-[11px] text-slate-400">{t('Kho: {vault} (dự án này đã nằm ở đây)', { vault: holder.name })}</p>;
  const open = vaults.filter((v) => v.enabled);
  if (open.length === 0) return <p className="text-[11px] text-amber-400">{t('Không có kho nào đang bật để ghi.')}</p>;
  return (
    <div className={labelClass}>
      {t('Kho để ghi')}
      <Select
        ariaLabel={t('Kho để ghi')}
        className="h-8 w-full text-xs"
        value={picked ?? ''}
        onChange={(name) => onPick(name === '' ? null : name)}
        placeholder={t('Chọn kho…')}
        options={open.map((v) => ({ value: v.name, label: `${v.name} — ${v.path}` }))}
      />
    </div>
  );
}

function AddForm({ rows, vaults, picked, onPick, onDone }: { rows: ProgressRow[]; vaults: ProgressVault[]; picked: string | null; onPick: (name: string | null) => void; onDone: () => void }) {
  const [project, setProject] = useState('');
  const [status, setStatus] = useState<string>('in-progress');
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [askNew, setAskNew] = useState(false);

  const send = async (isNew: boolean) => {
    const vault = chooseVault(project, rows, vaults, picked);
    const problem = addError({ project, status, text }, vault);
    if (problem || !vault) {
      setNotice({ ok: false, text: problem ?? t('Chọn kho để ghi dòng này.') });
      setAskNew(false);
      return;
    }
    setPending(true);
    try {
      const answer = await callApi<{ line: string }>('/api/progress/add', { method: 'POST', body: addBody({ project, status, text, vault, isNew }) });
      setNotice({ ok: true, text: t('Đã ghi: {line}', { line: answer.line }) });
      setText('');
      setAskNew(false);
      onDone();
    } catch (e) {
      const message = messageOf(e);
      setAskNew(lookAlikeError(message));
      setNotice({ ok: false, text: message });
    } finally {
      setPending(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void send(false);
  };

  return (
    <form className={panel} onSubmit={submit} aria-label={t('Ghi một dòng tiến độ')}>
      <h3 className="text-sm font-semibold text-slate-100">{t('Ghi một dòng tiến độ')}</h3>
      <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,10rem)]">
        <label className={labelClass}>
          {t('Dự án')}
          <Input list="progress-projects" value={project} onChange={(e) => setProject(e.target.value)} placeholder={t('tên-dự-án')} autoComplete="off" />
        </label>
        <div className={labelClass}>
          {t('Trạng thái')}
          <Select ariaLabel={t('Trạng thái')} className="h-8 w-full text-xs" value={status} onChange={setStatus} options={STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))} />
        </div>
      </div>
      <label className={`${labelClass} mt-3`}>
        {t('Nội dung (một dòng, tối đa {max} ký tự)', { max: MAX_TEXT })}
        <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX_TEXT} autoComplete="off" />
      </label>
      <div className="mt-3">
        <VaultChoice project={project} rows={rows} vaults={vaults} picked={picked} onPick={onPick} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" pending={pending}>
          {t('Ghi dòng')}
        </Button>
        {askNew && (
          <Button type="button" size="sm" variant="secondary" onClick={() => void send(true)} disabled={pending}>
            {t('Đây là dự án mới, ghi tiếp')}
          </Button>
        )}
      </div>
      {notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'mt-2 break-words text-[12px] text-emerald-400' : 'mt-2 break-words rounded border border-red-500/30 bg-red-500/10 p-2 text-[12px] text-red-300'}>
          {notice.text}
        </p>
      )}
    </form>
  );
}

function WatchForm({ rows, vaults, picked, onPick, onDone }: { rows: ProgressRow[]; vaults: ProgressVault[]; picked: string | null; onPick: (name: string | null) => void; onDone: () => void }) {
  const [project, setProject] = useState('');
  const [folder, setFolder] = useState('');
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const vault = chooseVault(project, rows, vaults, picked);
    const problem = watchError({ project, folder }, vault);
    if (problem || !vault) {
      setNotice({ ok: false, text: problem ?? t('Chọn kho để lưu thư mục theo dõi.') });
      return;
    }
    setPending(true);
    try {
      await callApi('/api/progress/watch', { method: 'POST', body: watchBody({ project, folder, vault }) });
      setNotice({ ok: true, text: t('Đã theo dõi thư mục {folder}', { folder: folder.trim() }) });
      setFolder('');
      onDone();
    } catch (err) {
      setNotice({ ok: false, text: messageOf(err) });
    } finally {
      setPending(false);
    }
  };

  return (
    <form className={panel} onSubmit={(e) => void submit(e)} aria-label={t('Theo dõi một thư mục')}>
      <h3 className="text-sm font-semibold text-slate-100">{t('Theo dõi một thư mục')}</h3>
      <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
        <label className={labelClass}>
          {t('Dự án')}
          <Input list="progress-projects" value={project} onChange={(e) => setProject(e.target.value)} placeholder={t('tên-dự-án')} autoComplete="off" />
        </label>
        <label className={labelClass}>
          {t('Thư mục (đường dẫn tuyệt đối)')}
          <Input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="/Users/…" autoComplete="off" />
        </label>
      </div>
      <div className="mt-3">
        <VaultChoice project={project} rows={rows} vaults={vaults} picked={picked} onPick={onPick} />
      </div>
      <div className="mt-3">
        <Button type="submit" size="sm" variant="secondary" pending={pending}>
          {t('Theo dõi')}
        </Button>
      </div>
      {notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'mt-2 break-words text-[12px] text-emerald-400' : 'mt-2 break-words rounded border border-red-500/30 bg-red-500/10 p-2 text-[12px] text-red-300'}>
          {notice.text}
        </p>
      )}
    </form>
  );
}

export function ProgressView() {
  const [rows, setRows] = useState<ProgressRow[] | null>(null);
  const [vaults, setVaults] = useState<ProgressVault[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [unwatchNotice, setUnwatchNotice] = useState<Notice>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, listed] = await Promise.all([callApi<{ projects: ProgressRow[] }>('/api/progress'), callApi<{ vaults: ProgressVault[] }>('/api/progress-vaults').catch(() => ({ vaults: [] as ProgressVault[] }))]);
      setRows(list.projects);
      setVaults(listed.vaults);
    } catch (e) {
      setRows(null);
      setError(messageOf(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const unwatch = async (row: ProgressRow) => {
    const vault = chooseVault(row.project, rows ?? [], vaults, picked);
    if (!vault) {
      setUnwatchNotice({ ok: false, text: t('Chọn kho (ở một trong hai biểu mẫu) rồi bấm "Bỏ theo dõi" lại.') });
      return;
    }
    try {
      await callApi('/api/progress/unwatch', { method: 'POST', body: unwatchBody({ project: row.project, vault }) });
      setUnwatchNotice({ ok: true, text: t('Đã bỏ theo dõi {project}', { project: row.project }) });
      void load();
    } catch (e) {
      setUnwatchNotice({ ok: false, text: messageOf(e) });
    }
  };

  const ordered = rows ? orderRows(rows) : [];
  const notice = rows ? conflictNotice(rows) : null;

  return (
    <div className="relative flex h-full w-full flex-col gap-4 overflow-auto p-6 text-sm text-slate-200">
      <div className="flex items-center gap-3">
        <h2 className="text-base font-semibold">{TITLES.progress}</h2>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="flex items-center gap-1.5 rounded border border-white/10 bg-white/5 px-2 py-1 text-xs text-slate-300 hover:bg-white/10 disabled:opacity-50"
        >
          <RefreshCw className={loading ? 'h-3 w-3 animate-spin' : 'h-3 w-3'} />
          {t('Tải lại')}
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded border border-red-500/30 bg-red-500/10 p-3 text-red-300">
          {t('Không đọc được tiến độ: {error}', { error })}
        </p>
      )}

      {/* the first load only: a reload keeps the list that is on the screen */}
      <Waiting cover loading={loading && !rows} job={t('Đang đọc nhật ký tiến độ')} />

      {notice && (
        <p role="status" className="rounded border border-amber-500/30 bg-amber-500/10 p-3 text-[12px] text-amber-300">
          {notice}
        </p>
      )}

      {rows && ordered.length === 0 && (
        <section className={`${panel} text-[13px] text-slate-300`}>
          <p className="font-medium text-slate-100">{t('Chưa có dự án nào trong nhật ký tiến độ.')}</p>
          <p className="mt-1 text-slate-400">{t('Một dự án xuất hiện ở đây khi có người ghi dòng đầu tiên (mg progress add) hoặc khi một thư mục được theo dõi (mg progress watch).')}</p>
        </section>
      )}

      {unwatchNotice && (
        <p role={unwatchNotice.ok ? 'status' : 'alert'} className={unwatchNotice.ok ? 'text-[12px] text-emerald-400' : 'rounded border border-red-500/30 bg-red-500/10 p-2 text-[12px] text-red-300'}>
          {unwatchNotice.text}
        </p>
      )}

      {ordered.length > 0 && (
        <ul className="flex flex-col gap-3" aria-label={t('Các dự án trong nhật ký tiến độ')}>
          {ordered.map((row) => (
            <ProjectCard key={row.project} row={row} onUnwatch={(r) => void unwatch(r)} />
          ))}
        </ul>
      )}

      {rows && (
        <>
          <datalist id="progress-projects">
            {rows.map((r) => (
              <option key={r.project} value={r.project} />
            ))}
          </datalist>
          <div className="grid gap-4 lg:grid-cols-2">
            <AddForm rows={rows} vaults={vaults} picked={picked} onPick={setPicked} onDone={() => void load()} />
            <WatchForm rows={rows} vaults={vaults} picked={picked} onPick={setPicked} onDone={() => void load()} />
          </div>
        </>
      )}

      <AgentWriteCard />

      <p className="text-[11px] text-slate-500">{t('Dòng mới cũng ghi được bằng lệnh mg progress add, hoặc do trợ lý ghi qua công cụ mg_progress_add.')}</p>
    </div>
  );
}
