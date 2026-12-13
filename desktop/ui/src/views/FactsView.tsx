// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261109-desktop-ui-raycast-redesign
import React, { useMemo } from 'react';
import { BookOpen } from 'lucide-react';
import { DataScreen, type Column, type ScreenChip } from '../components/ui/data-screen'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91); living-docs-exempt — table frame swap only
import { Badge } from '../components/ui/badge';
import { TITLES } from '../lib/nav'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 25, threshold T63)
import { Skeleton, WaitCenter, WaitPanel, useWaitPhase } from '../components/ui/Loading'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 27, thresholds T73 and T76)
import { t, tn } from '../lib/i18n/core.ts';

export interface TemporalFact {
  id: string;
  subject: string;
  predicate: string;
  value: string;
  valid_from: string | null;
  valid_until?: string | null;
  status: string; // "active" (no end date) | "superseded" (ended)
  asserted_by?: string | null; // the vault does not record who asserted a fact
  confidence?: number | null; // nor how sure; the tab shows neither
}

export interface FactsViewProps {
  facts: TemporalFact[];
  onRefresh: () => void;
  loading?: boolean;
  /** Stops the request that is running (Phase 27, L-2 = B). */
  onStop?: () => void;
  /** The text of the box at the top of the app: it filters this table (plan Phase 48, T134). */
  search?: string;
}

export function FactsView({ facts, onRefresh, loading, onStop, search = '' }: FactsViewProps) {
  const wait = useWaitPhase(!!loading);

  const searched = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return facts;
    return facts.filter((f) => f.subject.toLowerCase().includes(q) || f.predicate.toLowerCase().includes(q) || f.value.toLowerCase().includes(q));
  }, [facts, search]);

  const chips = useMemo<ScreenChip<TemporalFact>[]>(
    () => [
      { id: 'all', label: t('Tất cả'), keep: () => true },
      { id: 'active', label: t('Còn hiệu lực'), tone: 'emerald', keep: (f) => f.status === 'active' },
      { id: 'superseded', label: t('Đã hết hạn'), tone: 'amber', keep: (f) => f.status === 'superseded' },
    ],
    [],
  );

  const columns: Column<TemporalFact>[] = [
    {
      id: 'subject',
      header: t('Chủ Thể (Subject)'),
      sort: (r) => r.subject,
      cell: (row) => <span className="font-semibold text-slate-200">{row.subject}</span>,
    },
    {
      id: 'predicate',
      header: t('Quan Hệ (Predicate)'),
      sort: (r) => r.predicate,
      cell: (row) => <span className="font-mono text-sky-400">{row.predicate}</span>,
    },
    {
      id: 'value',
      header: t('Giá Trị Sự Thật (Value)'),
      sort: (r) => r.value,
      cell: (row) => <span className="text-slate-300">{row.value}</span>,
    },
    {
      id: 'status',
      header: t('Trạng Thái'),
      sort: (r) => r.status,
      cell: (row) => (
        <Badge tone={row.status === 'active' ? 'success' : row.status === 'superseded' ? 'warning' : 'danger'}>
          {row.status === 'active' ? 'Active' : row.status === 'superseded' ? 'Superseded' : 'Disputed'}
        </Badge>
      ),
    },
    {
      id: 'valid_from',
      header: t('Hiệu lực'),
      sort: (r) => r.valid_from,
      cell: (row) => (
        <span className="whitespace-nowrap font-mono text-[11px] text-slate-500">
          {row.valid_from ? row.valid_from.slice(0, 10) : '…'} → {row.valid_until ? row.valid_until.slice(0, 10) : t('nay')}
        </span>
      ),
    },
  ];

  return (
    <DataScreen
      storageKey="facts"
      icon={<BookOpen className="h-4 w-4" />}
      title={TITLES.facts}
      subtitle={t('Các sự thật ghi trong kho ghi chú của bạn, mỗi sự thật có ngày bắt đầu và ngày kết thúc (nếu đã hết hiệu lực).')}
      unit={t('sự thật')}
      rows={searched}
      rowKey={(r) => r.id}
      columns={columns}
      chips={chips}
      resetKey={search}
      groupBy={{ key: (f) => f.subject || '—', summary: (g) => tn(g.all, '{n} sự thật', '{n} fact', '{n} facts') }}
      onRefresh={onRefresh}
      refreshing={loading}
      empty={t('Không có sự thật nhận thức nào phù hợp bộ lọc.')}
      chipNote={search.trim() ? <span className="text-xs text-slate-400">{t('Đang lọc theo:')} &quot;<strong className="text-slate-200">{search.trim()}</strong>&quot;</span> : null} // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 48, T134): the filter box moved to the top of the app
      replaceTable={
        wait.phase === 'skeleton' ? (
          <Skeleton label={t('Đang đọc các sự thật')} />
        ) : wait.phase === 'long' ? (
          <WaitCenter>
            <WaitPanel job={t('Đang đọc các sự thật')} elapsed={wait.elapsed} onStop={onStop} />
          </WaitCenter>
        ) : undefined
      }
    />
  );
}
