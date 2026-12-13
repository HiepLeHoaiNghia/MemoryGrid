// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 21, threshold T45; Phase 23, threshold T55); living-docs-exempt — the care page of the engine app, described in the plan
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { callApi, isStopped } from '../lib/api';
import { t, tn } from '../lib/i18n/core.ts';
import { cn } from '../lib/utils';
import { batches, chosenVisible, toRenew, toggleAll, toggleOne } from '../lib/care-bulk';
import { useNoteReader } from '../lib/useNoteReader';
import { markNumbers, similarOnly, type SimilarGroup } from '../lib/care-similar';
import { ConflictsSection } from './CareViews';
import { RecurringTopics } from './VaultCareViews';
import { TITLES } from '../lib/nav'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 25, threshold T63)
import { isConsolidation, isHygieneReport, OLD_MG } from '../lib/care-shape'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, installed-app finding)
import { Waiting, WaitPanel, useWaitPhase } from '../components/ui/Loading'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 27, thresholds T73 and T75; Phase 31, thresholds T90 and T91); living-docs-exempt — shared wait states
import { DataScreen, type Column, type ScreenChip } from '../components/ui/data-screen'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91): the one table frame
import { ShieldCheck } from 'lucide-react';
import { isLatest } from '../lib/loading';

interface HygieneReport {
  scanned: number;
  rules: { stale_days: number; broken_links: boolean; duplicates: boolean };
  counts: { broken_links: number; duplicate_groups: number; extra_copies: number; stale: number };
  broken_links: { path: string; line: number; link: string }[];
  duplicates: { paths: string[] }[];
  stale: { path: string; age_days: number; modified: string }[];
  unread: { path: string; reason: string }[];
}

interface OldNotes {
  notes: { path: string; linked_from: number }[];
}

interface Consolidation {
  compared: number;
  enough: boolean;
  min_notes: number;
  clusters: SimilarGroup[];
}

type Kind = 'broken' | 'duplicate' | 'similar' | 'stale';

interface Row {
  key: string;
  kind: Kind;
  /** The note a click opens on the right. */
  path: string;
  /** What is wrong, in one line. */
  detail: string;
  tag: string;
  age?: number;
  /** The group of similar notes this row stands for (kind `similar`). */
  group?: SimilarGroup;
}

const ghost = 'rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50';
const primary = 'rounded-md border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs text-sky-300 hover:bg-sky-500/25 disabled:opacity-50';
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const KIND_LABEL: Record<Kind, string> = { broken: t('Liên kết hỏng'), duplicate: t('Trùng'), similar: t('Giống nhau'), stale: t('Cũ') }; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91); living-docs-exempt — the chip names of the chosen mock
/** The folder of a note, the group of the table (a note at the top of the folder has none). */
const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : t('Thư mục gốc'));

function rowsOf(report: HygieneReport, linked: Map<string, number>, similar: SimilarGroup[]): Row[] {
  const rows: Row[] = [];
  if (report.rules.broken_links) {
    for (const b of report.broken_links) {
      rows.push({ key: `b:${b.path}:${b.line}:${b.link}`, kind: 'broken', path: b.path, detail: t('dòng {line} trỏ tới {link}', { line: b.line, link: b.link }), tag: t('link gãy') });
    }
  }
  if (report.rules.duplicates) {
    for (const g of report.duplicates) {
      rows.push({ key: `d:${g.paths.join('|')}`, kind: 'duplicate', path: g.paths[0], detail: t('giống hệt {paths}', { paths: g.paths.slice(1).join(', ') }), tag: t('trùng {n}', { n: g.paths.length }) });
    }
  }
  for (const g of similar) {
    rows.push({ key: `g:${g.notes.map((n) => n.path).join('|')}`, kind: 'similar', path: g.notes[0].path, detail: t('giống {paths}', { paths: g.notes.slice(1).map((n) => n.path).join(', ') }), tag: t('giống {max}', { max: g.similarity.max }), group: g });
  }
  for (const s of report.stale) {
    const n = linked.get(s.path);
    rows.push({
      key: `s:${s.path}`,
      kind: 'stale',
      path: s.path,
      detail: n === undefined ? t('sửa lần cuối {date}', { date: s.modified }) : n > 0 ? tn(n, '{n} ghi chú trỏ tới', '{n} note links here', '{n} notes link here') : t('không ghi chú nào trỏ tới'),
      tag: tn(s.age_days, 'cũ {n} ngày', 'old {n} day', 'old {n} days'),
      age: s.age_days,
    });
  }
  return rows;
}


/** What is wrong with the notes (`mg memory hygiene`) as one table: broken links, exact copies, notes not touched for a long time. Old notes can be marked "seen, still true" many at once (`mg memory review --renew`, which only changes the date of the file and can be undone).
 * The private app adds two parts of its own, each a button of the filter row that opens in the right-hand panel (round g4, P-2 = A): `audit` (the audit of the knowledge folder) and `consolidation` (the consolidation run with a model). The engine app passes neither. */
export function EngineHygieneView({ audit, consolidation }: { audit?: ReactNode; consolidation?: ReactNode } = {}) {
  const [report, setReport] = useState<HygieneReport | null>(null);
  const [linked, setLinked] = useState<Map<string, number>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Row | null>(null);
  const reader = useNoteReader();
  const readerB = useNoteReader();
  const [similar, setSimilar] = useState<{ groups: SimilarGroup[]; enough: boolean; minNotes: number; compared: number } | null>(null);
  const [similarError, setSimilarError] = useState<string | null>(null);
  const [side, setSide] = useState<'note' | 'topics' | 'conflicts' | 'audit' | 'consolidation'>('note');
  const [second, setSecond] = useState(1);

  const run = useRef(0);
  const stopMain = useRef<AbortController | null>(null);
  const stopSimilar = useRef<AbortController | null>(null);
  const [similarLoading, setSimilarLoading] = useState(false);
  const similarWait = useWaitPhase(similarLoading);

  // The three answers are asked at once (plan Phase 27, T75): the table shows when the report is in, the old-notes counts and the similar groups join it when they come. A newer scan makes an older one's answers count for nothing.
  const load = useCallback(async () => {
    const mine = ++run.current;
    stopMain.current?.abort();
    stopSimilar.current?.abort();
    const main = new AbortController();
    const sim = new AbortController();
    stopMain.current = main;
    stopSimilar.current = sim;
    setLoading(true);
    setSimilarLoading(true);
    setError(null);
    setSimilarError(null);
    const current = () => isLatest(mine, run.current);
    const asked = callApi<unknown>('/api/vault-hygiene', { signal: main.signal });
    // how many notes point to each old note; the table still works without it
    void callApi<OldNotes>('/api/review?top=500', { signal: main.signal }).then(
      (old) => {
        if (current()) setLinked(new Map(old.notes.map((n) => [n.path, n.linked_from])));
      },
      () => {
        if (current()) setLinked(new Map());
      },
    );
    // notes that say nearly the same thing; the table still works without it
    void callApi<unknown>('/api/consolidate', { signal: sim.signal })
      .then((c) => {
        if (!isConsolidation(c)) throw new Error(OLD_MG);
        if (!current()) return;
        const done = c as Consolidation;
        setSimilar({ groups: done.clusters, enough: done.enough, minNotes: done.min_notes, compared: done.compared });
      })
      .catch((e: unknown) => {
        if (!current()) return;
        setSimilar(null);
        if (isStopped(e)) setInfo(t('Đã dừng việc so các ghi chú giống nhau. Bấm "Làm mới" để so lại.')); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91); living-docs-exempt — the refresh button is the frame's
        else setSimilarError(message(e));
      })
      .finally(() => {
        if (current()) setSimilarLoading(false);
      });
    try {
      const fresh = await asked;
      if (!isHygieneReport(fresh)) throw new Error(OLD_MG);
      if (current()) setReport(fresh as HygieneReport);
    } catch (e) {
      if (!current()) return;
      if (isStopped(e)) setInfo(t('Đã dừng. Bấm "Làm mới" để quét tiếp.'));
      else setError(message(e));
    } finally {
      if (current()) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => (report ? rowsOf(report, linked, similarOnly(similar?.groups ?? [], report.rules.duplicates ? report.duplicates : [])) : []), [report, linked, similar]);
  const selectable = useMemo(() => rows.filter((r) => r.kind === 'stale').map((r) => r.path), [rows]);
  const count = (k: Kind) => rows.filter((r) => r.kind === k).length;
  const picked = chosenVisible(selectable, chosen);
  const allPicked = selectable.length > 0 && picked === selectable.length;

  const show = (row: Row) => {
    setOpen(row);
    setSide('note');
    void reader.show(row.path);
    if (row.group) {
      setSecond(1);
      void readerB.show(row.group.notes[1].path);
    }
  };
  const showSecond = (group: SimilarGroup, i: number) => {
    setSecond(i);
    void readerB.show(group.notes[i].path);
  };

  const renew = async () => {
    const paths = toRenew(selectable, chosen);
    if (paths.length === 0) return;
    setBusy(true);
    setError(null);
    setInfo(null);
    let renewed = 0;
    let refused = 0;
    try {
      for (const part of batches(paths)) {
        // the engine says how many it changed and which it refused: that is what is reported, not the number asked for
        const r = await callApi<{ renewed: number; refused: unknown[] } | null>('/api/review/renew', { method: 'POST', body: { paths: part, apply: true } });
        if (!r || typeof r.renewed !== 'number') throw new Error(t('ứng dụng nền không trả lời đúng; chưa biết ghi chú nào đã đổi'));
        renewed += r.renewed;
        refused += r.refused.length;
      }
      setInfo(t('Đã đánh dấu {n} trên {total} ghi chú là đã xem, vẫn đúng{refused}. Chỉ ngày sửa của tệp đổi; có thể hoàn tác.', { n: renewed, total: paths.length, refused: refused > 0 ? t('; {n} ghi chú bị từ chối', { n: refused }) : '' }));
      setChosen(new Set());
      await load();
    } catch (e) {
      setError(message(e));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await callApi<{ restored: number; nothing?: string } | null>('/api/review/undo', { method: 'POST', body: { apply: true } });
      if (!r) throw new Error(t('ứng dụng nền không trả lời đúng; chưa biết ghi chú nào đã được trả lại'));
      setInfo(r.nothing ?? tn(r.restored, 'Đã trả lại ngày sửa của {n} ghi chú.', 'Restored the edit date of {n} note.', 'Restored the edit date of {n} notes.'));
      await load();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91); living-docs-exempt — the table frame of the care page is described in the plan: the table, the chips, the paging and the tick boxes are the one frame `DataScreen`; the chosen set stays a set of note paths, the frame asks for row keys (`s:<path>`)
  const chosenKeys = useMemo(() => new Set([...chosen].map((p) => `s:${p}`)), [chosen]);
  const chips = useMemo<ScreenChip<Row>[]>(
    () => [
      { id: 'all', label: t('Tất cả'), keep: () => true, tone: 'sky' },
      ...(report?.rules.broken_links ? [{ id: 'broken', label: KIND_LABEL.broken, keep: (r: Row) => r.kind === 'broken', tone: 'rose' as const }] : []),
      ...(report?.rules.duplicates ? [{ id: 'duplicate', label: KIND_LABEL.duplicate, keep: (r: Row) => r.kind === 'duplicate', tone: 'slate' as const }] : []),
      { id: 'stale', label: KIND_LABEL.stale, keep: (r: Row) => r.kind === 'stale', tone: 'amber' },
      { id: 'similar', label: KIND_LABEL.similar, keep: (r: Row) => r.kind === 'similar', tone: 'slate' },
    ],
    [report],
  );
  const columns = useMemo<Column<Row>[]>(
    () => [
      { id: 'path', header: t('Ghi chú'), mono: true, sort: (r) => r.path, cell: (r) => <span className="break-all">{r.path}</span> },
      { id: 'tag', header: t('Loại'), align: 'center', sort: (r) => KIND_LABEL[r.kind], cell: (r) => <span className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-300">{r.tag}</span> },
      { id: 'detail', header: t('Chi tiết'), cell: (r) => <span className="text-slate-400">{r.detail}</span> },
      { id: 'age', header: t('Tuổi'), align: 'center', sort: (r) => r.age, cell: (r) => (r.age === undefined ? '' : tn(r.age, '{n} ngày', '{n} day', '{n} days')) },
    ],
    [],
  );
  const sideButton = (id: 'topics' | 'conflicts' | 'audit' | 'consolidation', label: string) => (
    <button type="button" aria-pressed={side === id} onClick={() => setSide(side === id ? 'note' : id)} className={cn('inline-flex h-8 items-center rounded-md border px-2.5 text-xs', side === id ? 'border-sky-500/50 bg-sky-500/15 text-sky-300' : 'border-white/10 text-slate-300 hover:bg-white/5')}>
      {label}
    </button>
  );
  const fullWidth = side === 'audit' || side === 'consolidation';
  const emptyNote = (
    <div className="space-y-1">
      {rows.length === 0 && report && !similarError && !similarLoading ? (
        <p className="text-emerald-300/80">{tn(report.scanned, 'Không có gì cần để ý trong {n} ghi chú.', 'Nothing to look at in {n} note.', 'Nothing to look at in {n} notes.')}</p>
      ) : (
        <p>{t('Không có dòng nào trong nhóm này.')}</p>
      )}
      {similar && !similar.enough && count('similar') === 0 && <p>{t('Nhóm "Giống nhau": cần ít nhất {min} ghi chú có từ 20 từ trở lên thì mới so được ghi chú nào đi với ghi chú nào. Kho của bạn hiện có {compared}.', { min: similar.minNotes, compared: similar.compared })}</p>}
      {similarError && count('similar') === 0 && <p>{t('Nhóm "Giống nhau": chưa so được; xem dòng báo lỗi ở trên.')}</p>}
    </div>
  );

  const table = (
    <DataScreen<Row>
      storageKey="care"
      icon={<ShieldCheck className="h-4 w-4" />}
      title={TITLES.hygiene}
      subtitle={
        report
          ? t('Đã quét {n} ghi chú; quá {days} ngày không sửa là cũ. Luật chỉnh trong tệp .mg-hygiene.yaml ở thư mục kho. Chọn nhiều ghi chú cũ để đánh dấu một lần. Chạy trên máy bạn, không gọi mô hình, không sửa ghi chú nào.', { n: report.scanned, days: report.rules.stale_days })
          : t('Quét kho một lần: liên kết gãy, ghi chú trùng hệt, ghi chú giống nhau, ghi chú lâu không sửa.')
      }
      unit={t('dòng')}
      rows={rows}
      rowKey={(r) => r.key}
      columns={columns}
      chips={chips}
      groupBy={{ key: (r) => folderOf(r.path) }}
      selection={{
        chosen: chosenKeys,
        canSelect: (r) => r.kind === 'stale',
        onToggle: (key, on) => {
          const path = key.slice(2);
          if (chosen.has(path) !== on) setChosen(toggleOne(chosen, path));
        },
        onTogglePage: (keys, on) => {
          const next = new Set(chosen);
          for (const k of keys) {
            if (on) next.add(k.slice(2));
            else next.delete(k.slice(2));
          }
          setChosen(next);
        },
      }}
      onRowClick={show}
      selectedKey={open?.key ?? null}
      onRefresh={() => void load()}
      refreshing={loading || busy}
      empty={emptyNote}
      overlay={<Waiting cover loading={loading} job={t('Đang quét kho')} onStop={() => stopMain.current?.abort()} />}
      replaceTable={!report && !loading ? <p className="text-xs text-slate-500">{t('Chưa có kết quả quét. Bấm "Làm mới" để quét lại.')}</p> : undefined}
      actions={
        report && (
          <>
            {sideButton('topics', t('Chủ đề lặp lại'))}
            {sideButton('conflicts', t('Chỗ nói khác nhau'))}
            <button type="button" className={ghost} disabled={selectable.length === 0 || busy} onClick={() => setChosen(toggleAll(selectable, chosen))} aria-label={t('Chọn tất cả ghi chú cũ')}>
              {allPicked ? t('Bỏ chọn ghi chú cũ') : t('Chọn tất cả ghi chú cũ ({n})', { n: selectable.length })}
            </button>
            <button type="button" className={primary} disabled={picked === 0 || busy} onClick={() => void renew()}>
              {t('Đã xem, vẫn đúng ({n})', { n: picked })}
            </button>
            <button type="button" className={ghost} disabled={busy} onClick={() => void undo()}>
              {t('Hoàn tác lần gần nhất')}
            </button>
          </>
        )
      }
    />
  );

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden text-sm text-slate-200">
      {(error || info || similarError || (!loading && similarLoading && similarWait.phase !== 'none')) && (
        <div className="space-y-2 px-6 pt-3">
          {error && <p role="alert" className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">{error}</p>}
          {info && <p className="text-[11px] text-emerald-300/80">{info}</p>}
          {similarError && <p role="alert" className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-300">{t('Không so được các ghi chú giống nhau: {error}', { error: similarError })}</p>}
          {!loading && similarLoading && similarWait.phase !== 'none' && (
            <WaitPanel job={t('Đang so các ghi chú giống nhau (phần này lâu nhất)')} elapsed={similarWait.elapsed} onStop={() => stopSimilar.current?.abort()} compact />
          )}
        </div>
      )}
      {(audit || consolidation) && (
        <div className="flex shrink-0 items-center gap-2 border-b border-white/10 px-6 py-2" role="group" aria-label={t('Phần của trang Chăm sóc')}>
          <button type="button" aria-pressed={!fullWidth} onClick={() => setSide('note')} className={cn('inline-flex h-8 items-center rounded-md border px-2.5 text-xs', !fullWidth ? 'border-sky-500/50 bg-sky-500/15 text-sky-300' : 'border-white/10 text-slate-300 hover:bg-white/5')}>
            {t('Ghi chú cần chăm sóc')}
          </button>
          {audit && sideButton('audit', t('Kiểm toán tri thức'))}
          {consolidation && sideButton('consolidation', t('Củng cố bằng mô hình'))}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {!fullWidth && <div className="flex min-h-0 min-w-0 flex-[1.5] flex-col">{table}</div>}
        {report && (side !== 'note' || open) && (
          <div className={cn('min-w-0 overflow-auto bg-white/[0.03]', fullWidth ? 'flex-1' : 'border-l border-white/10 p-4', !fullWidth && (side === 'note' && open?.group ? 'flex-[2.2]' : 'flex-1'))}>
            {side === 'audit' && audit}
            {side === 'consolidation' && consolidation}
            {side === 'topics' && <RecurringTopics />}
            {side === 'conflicts' && <ConflictsSection />}
            {side === 'note' && open?.group && (
              <div className="flex gap-3">
                <div className="min-w-0 flex-1">
                  <p className="break-all font-mono text-[11px] text-slate-400">{open.group.notes[0].path}</p>
                  <pre className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-300">
                    {markNumbers(reader.text, readerB.text).map((p, i) => (p.mark ? <mark key={i} className="rounded bg-amber-400/25 px-0.5 text-amber-200">{p.text}</mark> : <Fragment key={i}>{p.text}</Fragment>))}
                  </pre>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="break-all font-mono text-[11px] text-slate-400">{open.group.notes[second].path}</p>
                  <pre className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-300">
                    {markNumbers(readerB.text, reader.text).map((p, i) => (p.mark ? <mark key={i} className="rounded bg-amber-400/25 px-0.5 text-amber-200">{p.text}</mark> : <Fragment key={i}>{p.text}</Fragment>))}
                  </pre>
                  {open.group.notes.length > 2 && (
                    <p className="mt-3 text-[11px] text-slate-500">
                      {t('Cùng nhóm, bấm để đọc thay ghi chú này:')}{' '}
                      {open.group.notes.map((n, i) => (i === 0 || i === second ? null : <button key={n.path} type="button" className="mr-2 font-mono text-sky-400 hover:underline" onClick={() => showSecond(open.group as SimilarGroup, i)}>{n.path}</button>))}
                    </p>
                  )}
                </div>
              </div>
            )}
            {side === 'note' && open && !open.group && (
              <>
                <p className="text-sm font-semibold text-slate-100">{open.path}</p>
                <p className="mb-3 mt-0.5 text-[11px] text-slate-500">{open.tag} · {open.detail}</p>
                <pre className="whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-300">{reader.text}</pre>
              </>
            )}
          </div>
        )}
      </div>
      {report && report.unread.length > 0 && (
        <p className="px-6 py-1.5 text-[11px] text-slate-500">{t('Không đọc được {n} tệp: {list}', { n: report.unread.length, list: report.unread.map((u) => u.path).join(', ') })}</p>
      )}
    </div>
  );
}
