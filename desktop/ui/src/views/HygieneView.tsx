// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261109-desktop-ui-raycast-redesign
import { useMemo } from 'react';
import { RotateCcw, CheckCircle2, ShieldCheck, X } from 'lucide-react';
import { DataScreen, type Column, type ScreenChip } from '../components/ui/data-screen'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91); living-docs-exempt — table frame swap only
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { TITLES } from '../lib/nav'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 25, threshold T63)
import { t } from '../lib/i18n/core.ts';

export interface StaleItem {
  path: string;
  last_reviewed: string;
  age_days: number;
  title: string;
}

export interface DisputedDoc {
  path: string;
  title: string;
  status: string;
  reason: string;
}

export interface HygieneReport {
  freshness_index: number;
  total_files_scanned: number;
  stale_count: number;
  expired_count?: number;
  dead_dep_count?: number;
  status_summary: {
    active: number;
    superseded: number;
    deprecated: number;
    disputed: number;
  };
  top_stale: StaleItem[];
  disputed_documents?: DisputedDoc[];
}

export interface AdvisoryOption {
  id: string;
  label: string;
  action: string;
  target: string;
  reason: string;
  recommended: boolean;
}

export interface TriageAdvisoryData {
  path: string;
  title: string;
  status: string;
  root_cause: string;
  advice: string;
  recommendation: string;
  options: AdvisoryOption[];
}

export interface HygieneViewProps {
  report: HygieneReport | null;
  onRefresh: () => void;
  onOpenAdvisory: (path: string) => void;
  advisoryData: TriageAdvisoryData | null;
  advisoryLoading: boolean;
  onCloseAdvisory: () => void;
  onApplySolution: (option: AdvisoryOption) => void;
  onExecuteAutoReview: (dryRun: boolean) => void;
  onExecuteRollback: () => void;
  loading?: boolean;
}

export function HygieneView({
  report,
  onRefresh,
  onOpenAdvisory,
  advisoryData,
  advisoryLoading,
  onCloseAdvisory,
  onApplySolution,
  onExecuteAutoReview,
  onExecuteRollback,
  loading,
}: HygieneViewProps) {
// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261109-desktop-ui-raycast-redesign

  const chips = useMemo<ScreenChip<StaleItem>[]>(
    () => [
      { id: 'all', label: t('Tất cả'), keep: () => true },
      { id: 'year', label: t('Quá 1 năm'), tone: 'rose', keep: (r) => r.age_days > 365 },
      { id: 'never', label: t('Chưa từng rà soát'), tone: 'amber', keep: (r) => !r.last_reviewed },
    ],
    [],
  );

  const columns: Column<StaleItem>[] = [
    {
      id: 'title',
      header: t('Tài Liệu Cần Rà Soát'),
      sort: (r) => r.title,
      cell: (row) => (
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-slate-100">{row.title || t('Không có tiêu đề')}</span>
          <span className="font-mono text-[10px] text-slate-500 truncate max-w-xs">{row.path}</span>
        </div>
      ),
    },
    {
      id: 'age_days',
      header: t('Tuổi Thọ'),
      align: 'right',
      sort: (r) => r.age_days,
      cell: (row) => (
        <span
          className={`font-mono font-medium ${
            row.age_days > 90 ? 'text-rose-400' : row.age_days > 45 ? 'text-amber-400' : 'text-slate-300'
          }`}
        >
          {t('{n} ngày', { n: row.age_days })}
        </span>
      ),
    },
    {
      id: 'last_reviewed',
      header: t('Review Cuối'),
      sort: (r) => r.last_reviewed,
      cell: (row) => (
        <span className="font-mono text-[11px] text-slate-400">{row.last_reviewed || t('Chưa ghi nhận')}</span>
      ),
    },
    {
      id: 'action',
      header: t('Hòa Giải'),
      cell: (row) => (
        <Button variant="outline" size="xs" onClick={() => onOpenAdvisory(row.path)}>
          {t('Tư vấn giải pháp')}
        </Button>
      ),
    },
  ];

  const freshness = report?.freshness_index ?? 100;
  const staleCount = report?.stale_count ?? 0;
  const scannedCount = report?.total_files_scanned ?? 0;

  // plan-exempt — plans/261125-mg-intake-recall-polish/plan.md (stream C3b): without a report the page said "100" for freshness; say there is none instead.
  if (!report && !loading) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center bg-[#060911]">
        <p className="text-sm text-slate-300">{t('Chưa có báo cáo quét vệ sinh.')}</p>
        <p className="text-[11px] text-slate-500">{t('Chạy bước quét vệ sinh của vault rồi tải lại.')}</p>
        <Button variant="outline" size="sm" onClick={() => onRefresh()}>
          {t('Tải lại')}
        </Button>
      </div>
    );
  }

  return (
    <div className="relative flex flex-1 flex-col p-4 gap-4 bg-[#060911] overflow-y-auto">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 shrink-0">
        <Card className="bg-slate-900/60 border-slate-800">
          <CardHeader className="p-3 pb-1">
            <CardTitle className="text-[11px] uppercase tracking-wider text-slate-400 font-medium">
              {t('Chỉ Số Tươi Mới (Freshness)')}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3 pt-0">
            <div className="flex items-baseline gap-2">
              <span
                className={`text-2xl font-bold tracking-tight ${
                  freshness >= 90 ? 'text-emerald-400' : freshness >= 70 ? 'text-amber-400' : 'text-rose-400'
                }`}
              >
                {freshness}%
              </span>
              <span className="text-[11px] text-slate-500">
                {freshness >= 90 ? t('Khỏe mạnh') : t('Cần rà soát')}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/60 border-slate-800">
          <CardHeader className="p-3 pb-1">
            <CardTitle className="text-[11px] uppercase tracking-wider text-slate-400 font-medium">
              {t('Tài Liệu Quá Hạn (Stale)')}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3 pt-0">
            <div className="text-2xl font-bold text-amber-400">{staleCount}</div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/60 border-slate-800">
          <CardHeader className="p-3 pb-1">
            <CardTitle className="text-[11px] uppercase tracking-wider text-slate-400 font-medium">
              {t('Tổng File Quét')}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3 pt-0">
            <div className="text-2xl font-bold text-slate-200">{scannedCount}</div>
          </CardContent>
        </Card>

        <Card className="bg-slate-900/60 border-slate-800">
          <CardHeader className="p-3 pb-1">
            <CardTitle className="text-[11px] uppercase tracking-wider text-slate-400 font-medium">
              {t('Trạng Thái Tài Liệu')}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3 pt-0">
            <div className="flex items-center gap-1.5 text-[11px] font-mono">
              <Badge tone="success">{report?.status_summary?.active ?? 0} active</Badge>
              <Badge tone="warning">{report?.status_summary?.superseded ?? 0} superseded</Badge>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Stale Documents Table — plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91); living-docs-exempt — table frame swap only */}
      <div className="flex min-h-[460px] flex-1 flex-col">
        <DataScreen
          storageKey="audit"
          icon={<ShieldCheck className="h-4 w-4" />}
          title={TITLES.audit}
          subtitle={t('Kiểm tra tính tươi mới, phát hiện mâu thuẫn kiến trúc và giải quyết tài liệu lỗi thời.')}
          unit={t('tài liệu')}
          rows={report?.top_stale ?? []}
          rowKey={(r) => r.path}
          columns={columns}
          chips={chips}
          groupBy={{ key: (r) => r.path.split('/').filter(Boolean).slice(0, 2).join('/') || '—' }}
          sortDefault={{ id: 'age_days', dir: 'desc' }}
          onRefresh={onRefresh}
          refreshing={loading}
          empty={t('Toàn bộ kho tri thức đạt chuẩn tươi mới! Không có tài liệu nào quá hạn.')}
          actions={
            <>
              <Button variant="outline" size="sm" onClick={() => onExecuteRollback()} disabled={staleCount === 0}>
                <RotateCcw className="mr-1.5 h-3 w-3" />
                {t('Hoàn tác 1-Click')}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => onExecuteAutoReview(false)} disabled={staleCount === 0}>
                <CheckCircle2 className="mr-1.5 h-3 w-3 text-emerald-400" />
                {t('Áp dụng Auto-Review')}
              </Button>
            </>
          }
        />
      </div>

      {/* Triage Advisory Modal / Drawer */}
      {(advisoryData || advisoryLoading) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in-0">
          <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-lg border border-slate-700 bg-slate-900 p-5 shadow-2xl text-slate-100">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-sky-400">{t('Tư Vấn Hòa Giải Tri Thức (Triage Advisory)')}</h3>
                <p className="font-mono text-[11px] text-slate-400 truncate max-w-sm mt-0.5">
                  {advisoryData?.path}
                </p>
              </div>
              <button
                onClick={onCloseAdvisory}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {advisoryLoading ? (
              <div className="flex h-48 items-center justify-center text-xs text-slate-400">
                <span className="animate-pulse">{t('Đang phân tích cấu trúc tài liệu...')}</span>
              </div>
            ) : advisoryData ? (
              <div className="flex flex-1 flex-col gap-3 overflow-y-auto py-3 text-xs">
                <div>
                  <span className="font-semibold text-slate-400 uppercase text-[10px] tracking-wider">{t('Nguyên nhân cốt lõi')}</span>
                  <p className="mt-0.5 text-slate-300 bg-slate-950/60 p-2.5 rounded border border-slate-800 leading-relaxed">
                    {advisoryData.root_cause}
                  </p>
                </div>

                <div>
                  <span className="font-semibold text-slate-400 uppercase text-[10px] tracking-wider">{t('Lời khuyên kiến trúc')}</span>
                  <p className="mt-0.5 text-slate-300 leading-relaxed">{advisoryData.advice}</p>
                </div>

                <div className="flex flex-col gap-1.5 mt-1">
                  <span className="font-semibold text-slate-400 uppercase text-[10px] tracking-wider">{t('Chọn giải pháp hòa giải')}</span>
                  {advisoryData.options.map((opt) => (
                    <div
                      key={opt.id}
                      onClick={() => onApplySolution(opt)}
                      className={`flex flex-col gap-1 p-2.5 rounded border cursor-pointer transition-all ${
                        opt.recommended
                          ? 'border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20'
                          : 'border-slate-800 bg-slate-950/50 hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-200">{opt.label}</span>
                        {opt.recommended && <Badge tone="accent">{t('Khuyến nghị')}</Badge>}
                      </div>
                      <p className="text-[11px] text-slate-400">{opt.reason}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
