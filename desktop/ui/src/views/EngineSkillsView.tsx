// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 10, threshold T14; Phase 11b, threshold T17); living-docs-exempt — new view of the engine app, described in the plan
import { useCallback, useEffect, useMemo, useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { callApi } from '../lib/api';
import { DataScreen, type Column, type ScreenChip } from '../components/ui/data-screen'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31 follow-up): "Đã học và độ mới" takes the one table frame
import { Waiting } from '../components/ui/Loading';
import { SkillEvalPanel } from './SkillEvalPanel';
import { SkillHealthView } from './SkillHealthView';
import { t } from '../lib/i18n/core.ts';

const box = 'flex h-full min-w-0 flex-1 flex-col gap-4 overflow-auto p-6 text-sm text-slate-200';
const headerButton = 'inline-flex h-8 items-center justify-center rounded-md border border-slate-700/60 bg-slate-900/60 px-3 text-xs text-slate-300 transition-colors hover:text-white disabled:opacity-50';

interface Bundled {
  name: string;
  description: string;
  cases: { total: number; negative: number } | null;
  problem?: string;
}

interface Learned {
  name: string;
  description?: string;
  status: string;
  detail?: string;
  problems?: string[];
}

interface SkillsReport {
  checked: boolean;
  bundled: Bundled[];
  learned_folder: string | null;
  learned: Learned[];
}

const STATUS: Record<string, { label: string; tone: string }> = {
  fresh: { label: t('Còn mới'), tone: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' },
  stale: { label: t('Đã cũ'), tone: 'text-amber-300 border-amber-500/30 bg-amber-500/10' },
  unchecked: { label: t('Chưa kiểm'), tone: 'text-slate-300 border-white/15 bg-white/5' },
  manual: { label: t('Kiểm bằng tay'), tone: 'text-slate-300 border-white/15 bg-white/5' },
  unpinned: { label: t('Chưa ghim nguồn'), tone: 'text-slate-300 border-white/15 bg-white/5' },
  invalid: { label: t('Không hợp lệ'), tone: 'text-red-300 border-red-500/30 bg-red-500/10' },
  refused: { label: t('Bị từ chối'), tone: 'text-red-300 border-red-500/30 bg-red-500/10' },
  error: { label: t('Lỗi khi kiểm'), tone: 'text-red-300 border-red-500/30 bg-red-500/10' },
};

const statusOf = (status: string) => STATUS[status] ?? { label: status, tone: 'text-slate-300 border-white/15 bg-white/5' };

type Part = 'board' | 'measure' | 'learned';

const PARTS: { id: Part; label: string }[] = [
  { id: 'board', label: t('Bảng sức khỏe') },
  { id: 'measure', label: t('Đo bằng mô hình của bạn') },
  { id: 'learned', label: t('Đã học và độ mới') },
];

/** The skills of the engine app. The first part is the same health table the private app shows (the rows come from `mg skill board`); the others measure a skill with the person's model and show the skills learned for them. */
export function EngineSkillsView({ searchQuery, onSearchQueryChange }: { searchQuery?: string; onSearchQueryChange?: (q: string) => void } = {}) {
  const [part, setPart] = useState<Part>('board');
  const [report, setReport] = useState<SkillsReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (check: boolean) => {
    setLoading(true);
    setError(null);
    try {
      setReport(await callApi<SkillsReport>(check ? '/api/skills?check=1' : '/api/skills'));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load(false);
  }, [load]);
  const learnedColumns = useMemo<Column<Learned>[]>(
    () => [
      { id: 'name', header: t('Kỹ năng'), mono: true, sort: (l) => l.name, cell: (l) => l.name },
      { id: 'status', header: t('Độ mới'), align: 'center', sort: (l) => statusOf(l.status).label, cell: (l) => <span className={`rounded border px-1.5 py-0.5 font-sans text-[10px] ${statusOf(l.status).tone}`}>{statusOf(l.status).label}</span> },
      { id: 'description', header: t('Mô tả'), cell: (l) => <span className="text-[11px] text-slate-400">{l.description}</span> },
      {
        id: 'detail',
        header: t('Ghi chú'),
        cell: (l) => (
          <div className="text-[11px]">
            {l.detail && <div className="text-slate-500">{l.detail}</div>}
            {l.problems?.map((p) => (
              <div key={p} className="text-red-300">
                {p}
              </div>
            ))}
          </div>
        ),
      },
    ],
    []
  );
  const learnedChips = useMemo<ScreenChip<Learned>[]>(
    () => [
      { id: 'all', label: t('Tất cả'), tone: 'sky', keep: () => true },
      { id: 'fresh', label: t('Còn mới'), tone: 'emerald', keep: (l) => l.status === 'fresh' },
      { id: 'stale', label: t('Đã cũ'), tone: 'amber', keep: (l) => l.status === 'stale' },
      { id: 'unchecked', label: t('Chưa kiểm'), tone: 'slate', keep: (l) => ['unchecked', 'manual', 'unpinned'].includes(l.status) },
      { id: 'bad', label: t('Có vấn đề'), tone: 'rose', keep: (l) => ['invalid', 'refused', 'error'].includes(l.status) },
    ],
    []
  );

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col">
      <nav className="flex gap-1 border-b border-white/10 px-6 pt-3" aria-label={t('Các phần của thẻ Kỹ năng')}>
        {PARTS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setPart(p.id)}
            className={`rounded-t-md px-3 py-1.5 text-xs ${part === p.id ? 'border border-b-0 border-white/15 bg-white/10 text-slate-100' : 'text-slate-400 hover:text-slate-200'}`}
          >
            {p.label}
          </button>
        ))}
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1">
        {part === 'board' && <SkillHealthView searchQuery={searchQuery} onSearchQueryChange={onSearchQueryChange} />}
        {part === 'measure' && (
          <div className={box}>
            {error && <p className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">{error}</p>}
            {report && <SkillEvalPanel skills={report.bundled} />}
          </div>
        )}
        {part === 'learned' && (
          <DataScreen<Learned>
            storageKey="skills-learned"
            icon={<GraduationCap className="h-4 w-4" />}
            title={t('Đã học cho bạn')}
            subtitle={
              <>
                {t('Các kỹ năng trợ lý đã học cho bạn (nằm trong thư mục ')}<code>skills-learned</code>{t(' của kho), và còn mới hay đã cũ so với nguồn của chúng.')}
              </>
            }
            unit={t('kỹ năng')}
            rows={report?.learned ?? []}
            rowKey={(l) => l.name}
            columns={learnedColumns}
            chips={learnedChips}
            groupBy={{ key: (l) => statusOf(l.status).label }}
            actions={
              <button type="button" className={headerButton} onClick={() => void load(true)} disabled={loading}>
                {loading ? t('Đang kiểm…') : t('Kiểm độ mới')}
              </button>
            }
            overlay={<Waiting cover loading={loading && !report} job={t('Đang đọc các kỹ năng đã học')} />}
            empty={
              <>
                {t('Chưa có kỹ năng nào được học. Khi bạn nhờ trợ lý học một công cụ (ví dụ "học cách dùng lệnh X"), kỹ năng sẽ được ghi vào ')}<code>skills-learned</code>{t(' trong kho của bạn và hiện ở đây.')}
              </>
            }
            replaceTable={error ? <p role="alert" className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">{error}</p> : undefined}
          />
        )}
      </div>
    </div>
  );
}
