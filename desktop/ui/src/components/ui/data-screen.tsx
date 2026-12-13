// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91); living-docs-exempt — the one table frame, described in the plan
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronLeft, ChevronRight, Layers, RefreshCw } from 'lucide-react';
import { chipCounts, groupPage, sortRows, type Chip, type PageGroup, type SortDir } from '../../lib/data-table';
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, pageAfterSizeChange, paginate, type PageSize } from '../../lib/paginate';
import { cn } from '../../lib/utils';
import { Checkbox } from './checkbox';
import { Select } from './select';
import { t } from '../../lib/i18n/core.ts';

export interface Column<Row> {
  id: string;
  header: string;
  cell: (row: Row) => ReactNode;
  /** a sort key; no key = the header does not sort */
  sort?: (row: Row) => string | number | null | undefined;
  align?: 'left' | 'center' | 'right';
  mono?: boolean;
  /** a header that is only for screen readers (a column of buttons) */
  srOnly?: boolean;
}

export type ChipTone = 'sky' | 'emerald' | 'amber' | 'rose' | 'slate';

export interface ScreenChip<Row> extends Chip<Row> {
  tone?: ChipTone;
  /** shown before the label, e.g. a star */
  icon?: ReactNode;
}

export interface DataScreenProps<Row> {
  /** the page's own name: the choice "Gom nhóm / Xem phẳng" is remembered per page under it */
  storageKey: string;
  icon: ReactNode;
  title: string;
  subtitle?: ReactNode;
  /** what a row is called ("kỹ năng", "công cụ"): used in "Hiện 1 đến 50 trên N kỹ năng" */
  unit: string;
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  columns: readonly Column<Row>[];
  chips?: readonly ScreenChip<Row>[];
  /** the chip picked first */
  initialChip?: string;
  /** a different value starts the list again on page 1 (a search text, a filter that lives outside the frame) */
  resetKey?: string;
  groupBy?: { key: (row: Row) => string; label?: (name: string) => ReactNode; summary?: (group: PageGroup<Row>) => ReactNode };
  /** buttons next to "Gom nhóm" */
  actions?: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** tick boxes in the first column */
  selection?: { chosen: ReadonlySet<string>; onToggle: (key: string, on: boolean) => void; onTogglePage: (keys: string[], on: boolean) => void; canSelect?: (row: Row) => boolean };
  onRowClick?: (row: Row) => void;
  selectedKey?: string | null;
  /** a note on the right of the chip row, e.g. the active search */
  chipNote?: ReactNode;
  /** a row that lives under the data row, e.g. a refusal or a note */
  rowExtra?: (row: Row) => ReactNode;
  empty?: ReactNode;
  /** an element laid over the whole screen while loading */
  overlay?: ReactNode;
  /** content that replaces the table (an error, a first-run hint) */
  replaceTable?: ReactNode;
  sortDefault?: { id: string; dir: SortDir };
}

const chipTone = (tone: ChipTone, on: boolean) =>
  ({
    sky: on ? 'bg-sky-500 text-white shadow-md' : 'bg-slate-900/80 border border-slate-800 text-slate-400 hover:text-slate-200',
    emerald: on ? 'bg-emerald-500/25 border border-emerald-400/50 text-emerald-300 shadow-md' : 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 hover:bg-emerald-500/20',
    amber: on ? 'bg-amber-500/25 border border-amber-400/50 text-amber-300 shadow-md' : 'bg-amber-500/10 border border-amber-500/20 text-amber-400 hover:bg-amber-500/20',
    rose: on ? 'bg-rose-500/25 border border-rose-400/50 text-rose-300 shadow-md' : 'bg-rose-500/10 border border-rose-500/20 text-rose-400 hover:bg-rose-500/20',
    slate: on ? 'bg-slate-700 text-white shadow-md' : 'bg-slate-800/80 border border-slate-700/80 text-slate-400 hover:text-slate-200',
  })[tone];

const sq = 'flex h-6 min-w-6 items-center justify-center rounded border px-1.5 text-[11px] transition-colors disabled:cursor-default disabled:opacity-40';
const idle = 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10';
const current = 'border-sky-500/40 bg-sky-500/15 text-sky-300';

/** The page numbers to draw: the first, the last, and the ones next to the current page, with a gap marker between. */
function numbers(page: number, pages: number): (number | 'gap')[] {
  const keep = [...new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages))].sort((a, b) => a - b);
  return keep.flatMap((n, i) => (i > 0 && n - keep[i - 1] > 1 ? (['gap', n] as (number | 'gap')[]) : [n]));
}

/**
 * The one frame of every page that has a table (round g14): the header with the count, the switch "Xem phẳng / Gom nhóm", the actions and "Làm mới"; the row of filter chips with a short page bar;
 * a table whose head stays in view; and the full page bar fixed under the table, so no page button needs a scroll to reach.
 */
export function DataScreen<Row>(props: DataScreenProps<Row>) {
  const { storageKey, icon, title, subtitle, unit, rows, rowKey, columns, chips = [], groupBy, actions, onRefresh, refreshing, selection, onRowClick, selectedKey, chipNote, rowExtra, empty, overlay, replaceTable } = props;
  const [chipId, setChipId] = useState(props.initialChip ?? chips[0]?.id ?? 'all');
  const [sort, setSort] = useState<{ id: string; dir: SortDir } | null>(props.sortDefault ?? null);
  const [page, setPage] = useState(1);
  const [size, setSizeState] = useState<PageSize>(DEFAULT_PAGE_SIZE);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [grouped, setGrouped] = useState(() => {
    try {
      return window.localStorage.getItem(`mg-grouped-${storageKey}`) === 'true';
    } catch {
      return false;
    }
  });
  useEffect(() => setPage(1), [chipId, props.resetKey, sort?.id, sort?.dir]);

  const counts = useMemo(() => chipCounts(rows, chips), [rows, chips]);
  const filtered = useMemo(() => {
    const chip = chips.find((c) => c.id === chipId);
    const kept = chip ? rows.filter(chip.keep) : [...rows];
    const col = sort ? columns.find((c) => c.id === sort.id) : undefined;
    return col?.sort && sort ? sortRows(kept, col.sort, sort.dir) : kept;
  }, [rows, chips, chipId, sort, columns]);
  const view = paginate(filtered, page, size);
  const groups = useMemo(() => (grouped && groupBy ? groupPage(view.rows, filtered, groupBy.key) : null), [grouped, groupBy, view.rows, filtered]);

  const toggleGrouped = () => {
    const next = !grouped;
    setGrouped(next);
    setPage(1);
    try {
      window.localStorage.setItem(`mg-grouped-${storageKey}`, String(next));
    } catch {
      // the choice is only not remembered: private browsing has no storage
    }
  };
  const setSize = (next: PageSize) => {
    setPage(pageAfterSizeChange(view.page, size, next));
    setSizeState(next);
  };
  const clickSort = (col: Column<Row>) => {
    if (!col.sort) return;
    setSort((s) => (s?.id === col.id ? { id: col.id, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { id: col.id, dir: 'asc' }));
  };
  const arrow = (col: Column<Row>) => {
    if (!col.sort) return null;
    if (sort?.id !== col.id) return <ArrowUpDown className="ml-1 inline h-3 w-3 opacity-30 transition-opacity group-hover:opacity-70" />;
    return sort.dir === 'asc' ? <ArrowUp className="ml-1 inline h-3 w-3 text-sky-400" /> : <ArrowDown className="ml-1 inline h-3 w-3 text-sky-400" />;
  };

  const span = columns.length + (selection ? 1 : 0);
  const selectable = (row: Row) => (selection?.canSelect ? selection.canSelect(row) : true);
  const pageKeys = view.rows.filter(selectable).map(rowKey);
  const allTicked = pageKeys.length > 0 && pageKeys.every((k) => selection?.chosen.has(k));
  const someTicked = pageKeys.some((k) => selection?.chosen.has(k));

  const renderRow = (row: Row, idx: number) => {
    const key = rowKey(row);
    return (
      <Fragment key={key}>
        <tr
          onClick={onRowClick ? () => onRowClick(row) : undefined}
          className={cn('transition-colors', onRowClick && 'cursor-pointer', selectedKey === key ? 'bg-sky-500/15' : idx % 2 === 0 ? 'bg-transparent hover:bg-white/[0.02]' : 'bg-white/[0.01] hover:bg-white/[0.03]')}
        >
          {selection && (
            <td className="w-8 py-2.5 pl-4" onClick={(e) => e.stopPropagation()}>
              {selectable(row) ? <Checkbox aria-label={t('Chọn {key}', { key })} checked={selection.chosen.has(key)} onCheckedChange={(on) => selection.onToggle(key, on === true)} /> : null}
            </td>
          )}
          {columns.map((col, i) => (
            <td key={col.id} className={cn('px-4 py-2.5', col.align === 'center' && 'whitespace-nowrap text-center', col.align === 'right' && 'whitespace-nowrap text-right', col.mono && 'font-mono', i === 0 ? 'font-medium text-white' : 'text-slate-300')}>
              {col.cell(row)}
            </td>
          ))}
        </tr>
        {rowExtra?.(row)}
      </Fragment>
    );
  };

  const shortBar = (
    <span className="ml-auto flex shrink-0 items-center gap-1 text-[11px] text-slate-400" role="group" aria-label={t('Chia trang gọn')}>
      <button type="button" className={`${sq} ${idle}`} disabled={view.page <= 1} onClick={() => setPage(view.page - 1)} aria-label={t('Trang trước (gọn)')}>
        <ChevronLeft className="h-3 w-3" />
      </button>
      <span className="min-w-[88px] text-center text-slate-300">{view.total === 0 ? '0 / 0' : `${view.from}–${view.to} / ${view.total}`}</span>
      <button type="button" className={`${sq} ${idle}`} disabled={view.page >= view.pages} onClick={() => setPage(view.page + 1)} aria-label={t('Trang sau (gọn)')}>
        <ChevronRight className="h-3 w-3" />
      </button>
    </span>
  );

  return (
    <div className="relative flex h-full flex-1 flex-col overflow-hidden bg-[#070b14] font-sans text-slate-100">
      {overlay}
      <header className="flex flex-shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-white/[0.08] bg-[#090d16]/90 px-3 py-2.5 backdrop-blur-md sm:px-6">
        <div className="flex min-w-[14rem] flex-1 items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-400/30 bg-sky-500/10 text-sky-400">{icon}</div>
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 whitespace-nowrap text-sm font-semibold tracking-wide text-white">
              {title}
              <span className="rounded-full border border-sky-500/30 bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] font-normal text-sky-300">
                {rows.length} {unit}
              </span>
            </h1>
            {subtitle && (
              <p className="line-clamp-2 text-[11px] text-slate-400" title={typeof subtitle === 'string' ? subtitle : undefined}>
                {subtitle}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 [&_button]:whitespace-nowrap">
          {actions}
          {groupBy && (
            <button
              type="button"
              aria-pressed={grouped}
              onClick={toggleGrouped}
              className={cn('inline-flex h-8 items-center justify-center rounded-md border px-3 text-xs transition-colors', grouped ? 'border-sky-400/50 bg-sky-500/20 text-sky-300' : 'border-slate-700/60 bg-slate-900/60 text-slate-400 hover:text-slate-200')}
            >
              <Layers className="mr-1.5 h-3.5 w-3.5" />
              {grouped ? t('Gom nhóm') : t('Xem phẳng')}
            </button>
          )}
          {onRefresh && (
            <button type="button" onClick={onRefresh} disabled={refreshing} className="inline-flex h-8 items-center justify-center rounded-md border border-slate-700/60 bg-slate-900/60 px-3 text-xs text-slate-300 transition-colors hover:text-white disabled:opacity-50">
              <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', refreshing && 'animate-spin')} />
              {t('Làm mới')}
            </button>
          )}
        </div>
      </header>

      <div className="flex flex-shrink-0 flex-wrap items-center gap-x-2 gap-y-2 border-b border-white/[0.06] bg-[#080c16]/50 px-4 py-2 text-xs">
        {chips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 [&_button]:whitespace-nowrap" role="group" aria-label={t('Lọc')}>
            {chips.map((c) => (
              <button key={c.id} type="button" aria-pressed={chipId === c.id} onClick={() => setChipId(c.id)} className={cn('flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-all', chipTone(c.tone ?? 'slate', chipId === c.id))}>
                {c.icon}
                {c.label} ({counts[c.id] ?? 0})
              </button>
            ))}
          </div>
        )}
        {chipNote}
        {!replaceTable && shortBar}
      </div>

      {replaceTable ? (
        <div className="min-h-0 flex-1 overflow-auto p-3 sm:p-6">{replaceTable}</div>
      ) : (
        <>
          <div className="relative flex min-h-0 flex-1 overflow-hidden">
            <div className="flex-1 overflow-auto px-3 pb-3 sm:px-6 sm:pb-4">
              <div className="mt-4 rounded-xl border border-white/[0.08] bg-[#0a0f1d]/80 shadow-xl">
                <table className="w-full min-w-[520px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="select-none border-b border-white/[0.08] font-medium text-slate-400">
                      {selection && (
                        <th className="sticky top-0 z-10 w-8 bg-[#0d1322] py-3 pl-4">
                          <Checkbox aria-label={t('Chọn tất cả trên trang')} checked={allTicked ? true : someTicked ? 'indeterminate' : false} disabled={pageKeys.length === 0} onCheckedChange={(on) => selection.onTogglePage(pageKeys, on === true)} />
                        </th>
                      )}
                      {columns.map((col) => (
                        <th
                          key={col.id}
                          scope="col"
                          aria-sort={sort?.id === col.id ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                          onClick={() => clickSort(col)}
                          className={cn('group sticky top-0 z-10 bg-[#0d1322] px-4 py-3 transition-colors', col.sort && 'cursor-pointer hover:text-white', col.align === 'center' && 'text-center', col.align === 'right' && 'text-right', col.mono && col.align !== 'center' && 'font-mono')}
                        >
                          {col.srOnly ? <span className="sr-only">{col.header}</span> : col.header}
                          {arrow(col)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {view.total === 0 && (
                      <tr>
                        <td colSpan={span} className="py-12 text-center text-slate-500">
                          {empty ?? t('Không có dòng nào khớp với bộ lọc hiện tại.')}
                        </td>
                      </tr>
                    )}
                    {!groups && view.rows.map(renderRow)}
                    {groups?.map((g) => (
                      <Fragment key={g.name}>
                        <tr onClick={() => setFolded((f) => ({ ...f, [g.name]: !f[g.name] }))} className="cursor-pointer border-y border-white/[0.08] bg-slate-900/90 transition-colors hover:bg-slate-800/90">
                          <td colSpan={span} className="px-4 py-2.5">
                            <div className="flex w-full items-center justify-between">
                              <div className="flex items-center gap-2">
                                {folded[g.name] ? <ChevronRight className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
                                <span className="text-xs font-semibold text-sky-300">{groupBy?.label ? groupBy.label(g.name) : g.name}</span>
                                <span className="rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                                  {g.all} {unit}
                                </span>
                              </div>
                              <span className="text-[11px] font-normal text-slate-400">
                                {groupBy?.summary?.(g)}
                                {g.shown !== g.all ? `${groupBy?.summary ? ' • ' : ''}${t('{n} ở trang này', { n: g.shown })}` : ''}
                              </span>
                            </div>
                          </td>
                        </tr>
                        {!folded[g.name] && g.rows.map(renderRow)}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <nav aria-label={t('Chia trang')} className="flex flex-shrink-0 flex-wrap items-center gap-2 border-t border-white/[0.12] bg-[#090d16] px-4 py-1.5 text-[11px] text-slate-400 shadow-[0_-6px_14px_rgba(0,0,0,0.35)] sm:px-6">
            <span>{view.total === 0 ? t('Không có dòng nào') : t('Hiện {from} đến {to} trên {total} {unit}', { from: view.from, to: view.to, total: view.total, unit })}</span>
            <span className="ml-auto flex items-center gap-1">
              <button type="button" className={`${sq} ${idle}`} disabled={view.page <= 1} onClick={() => setPage(view.page - 1)} aria-label={t('Trang trước')}>
                <ChevronLeft className="h-3 w-3" />
              </button>
              {numbers(view.page, view.pages).map((n, i) =>
                n === 'gap' ? (
                  <span key={`gap${i}`} className="px-1">…</span>
                ) : (
                  <button key={n} type="button" className={`${sq} ${n === view.page ? current : idle}`} aria-current={n === view.page ? 'page' : undefined} onClick={() => setPage(n)}>
                    {n}
                  </button>
                )
              )}
              <button type="button" className={`${sq} ${idle}`} disabled={view.page >= view.pages} onClick={() => setPage(view.page + 1)} aria-label={t('Trang sau')}>
                <ChevronRight className="h-3 w-3" />
              </button>
            </span>
            <label className="flex items-center gap-1.5">
              {t('Mỗi trang')}
              <Select ariaLabel={t('Số dòng mỗi trang')} value={String(size)} onChange={(v) => setSize(Number(v) as PageSize)} options={PAGE_SIZES.map((s) => ({ value: String(s), label: String(s) }))} className="h-6 w-16" />
            </label>
          </nav>
        </>
      )}
    </div>
  );
}
