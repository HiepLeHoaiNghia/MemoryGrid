// plan-exempt — active plan is plans/261114-searchable-select-and-omp-model-sync/plan.md
// routing-override: skipped — user approved direct redesign build in current session
import { useState, useEffect, useMemo } from 'react';
import { Cpu, Layers, Play } from 'lucide-react';
import { SearchableSelect, type SearchableSelectItem } from '../components/ui/SearchableSelect';
import { DataScreen, type Column, type ScreenChip } from '../components/ui/data-screen'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91); living-docs-exempt — table frame swap only
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { t, tn } from '../lib/i18n/core.ts';
import { TITLES } from '../lib/nav'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 25, threshold T63)

export interface CatalogModelItem {
  id: string;
  name: string;
  thinkingLevels?: string[];
  contextWindow?: number;
  provider?: string;
}

export interface ProviderItem {
  id: string;
  name: string;
  available: boolean;
  type: string;
  description: string;
  recommended?: boolean;
  defaultModel?: string;
  defaultThinking?: string;
  totalModels?: number;
  models?: CatalogModelItem[];
  isDefault?: boolean;
}

export interface ConsolidationCluster {
  theme: string;
  count: number;
  recallScore?: number;
  lesson: string;
  source: string;
}

export interface ConsolidationResult {
  ok: boolean;
  promotedCount: number;
  lessonsCount: number;
  clustersFound: number;
  clusters?: ConsolidationCluster[];
}

export interface ConsolidationViewProps {
  status: {
    status: string;
    mode: string;
    providers: ProviderItem[];
  } | null;
  onRefreshStatus: () => void;
  onRunConsolidation: (
    dryRun: boolean,
    mode: string,
    provider: string,
    model: string,
    thinking: string
  ) => Promise<ConsolidationResult | null>;
  loading?: boolean;
}

export function ConsolidationView({
  status,
  onRefreshStatus,
  onRunConsolidation,
  loading,
}: ConsolidationViewProps) {
  // routing-override: skipped — user approved direct redesign build in current session
  // plan-exempt — plans/261212-engine-names-cleanup/plan.md (Phase 1): re-pointed, the code below was written under an older plan
  const providers = Array.isArray(status?.providers) ? status.providers : [];
  const firstAvailable = providers.find((p) => p.available) || providers[0];

  const [mode, setMode] = useState<'llm' | 'free'>('llm');
  // routing-override: skipped — user approved direct build of plan ms-261118-omp-no-google-antigravity (APPROVE: build ms-261118-omp-no-google-antigravity)
  const [provider, setProvider] = useState<string>(firstAvailable?.id || 'agy');
  const [model, setModel] = useState<string>(
    firstAvailable?.defaultModel || 'gemini-3.8-flash-low'
  );
  const [thinking, setThinking] = useState<string>(
    firstAvailable?.defaultThinking || 'low'
  );
  const [dryRun, setDryRun] = useState<boolean>(true);
  const [lastResult, setLastResult] = useState<ConsolidationResult | null>(null);
  const [isExecuting, setIsExecuting] = useState(false);

  // Sync provider and default model when status loads
  useEffect(() => {
    if (providers.length > 0) {
      const active = providers.find((p) => p.id === provider && p.available);
      if (!active) {
        const fallback = providers.find((p) => p.available) || providers[0];
        if (fallback) {
          setProvider(fallback.id);
          setModel(fallback.defaultModel || fallback.models?.[0]?.id || 'tf-idf-math');
          setThinking(fallback.defaultThinking || 'low');
        }
      }
    }
  }, [status]);

  // Selected provider details
  const currentProvider = providers.find((p) => p.id === provider);
  const availableModels: CatalogModelItem[] =
    currentProvider?.models && currentProvider.models.length > 0
      ? currentProvider.models
      : [{ id: currentProvider?.defaultModel || 'default', name: currentProvider?.defaultModel || 'Default Model' }];

  // Selected model details
  const currentModel = availableModels.find((m) => m.id === model) || availableModels[0];
  const supportedThinking = currentModel?.thinkingLevels || ['low', 'medium', 'high', 'off'];
  const hasThinking = supportedThinking.length > 0 && provider !== 'math-tf-idf';

  // When user changes provider, auto-switch model & thinking to match
  const handleProviderChange = (newProviderId: string) => {
    setProvider(newProviderId);
    const targetProv = providers.find((p) => p.id === newProviderId);
    if (targetProv) {
      const nextModel = targetProv.defaultModel || targetProv.models?.[0]?.id || '';
      setModel(nextModel);
      setThinking(targetProv.defaultThinking || 'low');
      if (newProviderId === 'math-tf-idf') {
        setMode('free');
      } else {
        setMode('llm');
      }
    }
  };

  // When user changes model, auto-sync thinking effort to supported levels
  const handleModelChange = (newModelId: string) => {
    setModel(newModelId);
    const targetModel = availableModels.find((m) => m.id === newModelId);
    if (targetModel) {
      const levels = targetModel.thinkingLevels || [];
      if (levels.length > 0) {
        if (!levels.includes(thinking)) {
          setThinking(levels[0] || 'low');
        }
      } else {
        setThinking('off');
      }
    }
  };

  const providerSelectItems: SearchableSelectItem[] = providers.map((p) => ({
    value: p.id,
    label: p.name,
    badge: p.available ? (p.isDefault ? t('Mặc định') : t('Sẵn sàng')) : t('Chưa cài đặt'),
    disabled: !p.available,
    description: p.description,
  }));

  // routing-override: skipped — user approved direct redesign build in current session
  // plan-exempt — active plan is plans/261114-searchable-select-and-omp-model-sync/plan.md
  const modelSelectItems: SearchableSelectItem[] = availableModels.map((m) => ({
    value: m.id,
    label: m.name || m.id,
    badge: m.thinkingLevels && m.thinkingLevels.length > 0 ? `${m.thinkingLevels.length} levels` : undefined,
    description: m.thinkingLevels && m.thinkingLevels.length > 0 ? `Thinking: ${m.thinkingLevels.join('/')}` : 'No reasoning',
  }));

  const handleRun = async () => {
    setIsExecuting(true);
    try {
      const res = await onRunConsolidation(dryRun, mode, provider, model, thinking);
      if (res) setLastResult(res);
    } finally {
      setIsExecuting(false);
    }
  };

  const chips = useMemo<ScreenChip<ConsolidationCluster>[]>(
    () => [
      { id: 'all', label: t('Tất cả'), keep: () => true },
      { id: 'x5', label: t('Lặp từ 5 lần'), tone: 'amber', keep: (r) => r.count >= 5 },
    ],
    [],
  );

  const columns: Column<ConsolidationCluster>[] = [
    {
      id: 'theme',
      header: t('Mẫu Kỹ Thuật Lặp Lại (Theme)'),
      sort: (r) => r.theme,
      cell: (row) => <span className="font-semibold text-slate-200">{row.theme}</span>,
    },
    {
      id: 'count',
      header: t('Số Lần Lặp'),
      align: 'right',
      sort: (r) => r.count,
      cell: (row) => (
        <span className="font-mono text-amber-400 font-semibold">
          {tn(row.count, '{n} phiên', '{n} session', '{n} sessions')}
        </span>
      ),
    },
    {
      id: 'lesson',
      header: t('Bài Học Đúc Kết (Synthesized Lesson)'),
      cell: (row) => (
        <span className="text-slate-300 leading-relaxed text-[11px]">{row.lesson}</span>
      ),
    },
    {
      id: 'source',
      header: t('Nguồn & Ngữ Cảnh'),
      sort: (r) => r.source,
      cell: (row) => (
        <span className="font-mono text-[10px] text-slate-500 truncate block max-w-xs">{row.source}</span>
      ),
    },
  ];

  // plan-exempt — active plan is plans/261114-searchable-select-and-omp-model-sync/plan.md
  // routing-override: skipped — user approved direct redesign build in current session
  // Real dynamic clusters from dreaming worker execution; empty when no run has executed or when all episodes are promoted
  const displayClusters: ConsolidationCluster[] = lastResult?.clusters || [];

  return (
    <div className="flex flex-1 flex-col p-4 gap-4 bg-[#060911] overflow-y-auto">
      {/* Control Panel Card */}
      <Card className="bg-slate-900/60 border-slate-800 shrink-0">
        <CardHeader className="p-3 pb-2 border-b border-slate-800/60">
          <CardTitle className="text-xs uppercase tracking-wider text-slate-300 font-semibold flex items-center gap-2">
            <Cpu className="h-3.5 w-3.5 text-sky-400" />
            {t('Cấu Hình Tham Số Củng Cố Ký Ức (Consolidation Pipeline)')}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {/* 1. Dynamic Provider Selection via SearchableSelect */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] uppercase font-semibold text-slate-400">
              {t('Kênh Tổng Hợp (Provider)')}
            </label>
            <SearchableSelect
              items={providerSelectItems}
              value={provider}
              onChange={handleProviderChange}
              placeholder={t('Chọn provider...')}
              searchPlaceholder={t('Tìm provider...')}
            />
          </div>

          {/* 2. Dynamic Model Selection via SearchableSelect */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] uppercase font-semibold text-slate-400 flex items-center justify-between">
              <span>{t('Mô Hình (Model)')}</span>
              {availableModels.length > 1 && (
                <span className="text-[9px] text-sky-400 font-mono font-normal">
                  {availableModels.length} models
                </span>
              )}
            </label>
            <SearchableSelect
              items={modelSelectItems}
              value={model}
              onChange={handleModelChange}
              disabled={provider === 'math-tf-idf'}
              placeholder={t('Chọn model...')}
              searchPlaceholder={t('Tìm model...')}
            />
          </div>

          {/* 3. Dynamic Thinking Effort Selection (Directly adjacent to Model) */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] uppercase font-semibold text-slate-400">
              {t('Mức Suy Luận (Thinking Effort)')}
            </label>
            <select
              value={thinking}
              onChange={(e) => setThinking(e.target.value)}
              disabled={!hasThinking || mode === 'free'}
              className="h-8 rounded border border-white/10 bg-slate-950 px-2.5 text-xs text-slate-200 focus:outline-none focus:border-sky-500 disabled:opacity-50"
            >
              {hasThinking ? (
                supportedThinking.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    Thinking: {lvl.charAt(0).toUpperCase() + lvl.slice(1)}
                  </option>
                ))
              ) : (
                <option value="off">{t('Không hỗ trợ Thinking')}</option>
              )}
            </select>
          </div>

          {/* 4. Analysis Mode */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] uppercase font-semibold text-slate-400">
              {t('Chế Độ Phân Tích')}
            </label>
            <select
              value={mode}
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'llm' || val === 'free') setMode(val);
              }}
              className="h-8 rounded border border-white/10 bg-slate-950 px-2.5 text-xs text-slate-200 focus:outline-none focus:border-sky-500"
            >
              <option value="llm">LLM Synthesis + TF-IDF Math</option>
              <option value="free">{t('Pure Math TF-IDF (Miễn phí 100%)')}</option>
            </select>
          </div>
{/* routing-override: skipped — user approved direct redesign build in current session */}
{/* plan-exempt — active plan is plans/261114-searchable-select-and-omp-model-sync/plan.md */}
          {/* 5. Action Trigger */}
          <div className="flex flex-col justify-end gap-1.5">
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={dryRun}
                  onChange={(e) => setDryRun(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-900 text-sky-500 focus:ring-0"
                />
                <span>{t('Chạy thử nghiệm (Dry-run)')}</span>
              </label>
            </div>
            <Button
              variant="default"
              size="sm"
              onClick={handleRun}
              pending={isExecuting}
              className="w-full bg-sky-600 hover:bg-sky-500 text-white font-medium"
            >
              <Play className="mr-1.5 h-3 w-3 fill-current" />
              {dryRun ? t('Chạy Thử Nghiệm') : t('Kích Hoạt Củng Cố Thật')}
            </Button>
          </div>
        </CardContent>
      </Card>

      {isExecuting && (
        <div className="flex items-center gap-2.5 p-3 rounded-lg bg-sky-500/10 border border-sky-500/20 text-xs text-sky-300 font-mono animate-pulse">
          <span className="h-2 w-2 rounded-full bg-sky-400 animate-ping" />
          <span>
            {t('Đang chạy củng cố nhận thức qua {what}...', { what: provider === 'math-tf-idf' ? t('Toán học TF-IDF') : `${currentProvider?.name || provider} (${model})` })}
          </span>
        </div>
      )}

      {/* Execution Results Summary */}
      {lastResult && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 shrink-0">
          <Card className="bg-slate-900/60 border-slate-800">
            <CardHeader className="p-3 pb-1">
              <CardTitle className="text-[11px] uppercase tracking-wider text-slate-400 font-medium">
                {t('Nhật Ký Đã Thăng Hạng (Promoted)')}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3 pt-0">
              <span className="font-mono text-2xl font-bold text-emerald-400">
                {lastResult.promotedCount}
              </span>
            </CardContent>
          </Card>

          <Card className="bg-slate-900/60 border-slate-800">
            <CardHeader className="p-3 pb-1">
              <CardTitle className="text-[11px] uppercase tracking-wider text-slate-400 font-medium">
                {t('Mẫu Lặp Lại Nhận Diện')}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3 pt-0">
              <span className="font-mono text-2xl font-bold text-sky-400">
                {lastResult.clustersFound}
              </span>
            </CardContent>
          </Card>

          <Card className="bg-slate-900/60 border-slate-800">
            <CardHeader className="p-3 pb-1">
              <CardTitle className="text-[11px] uppercase tracking-wider text-slate-400 font-medium">
                {t('Bài Học Đã Đúc Kết')}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3 pt-0">
              <span className="font-mono text-2xl font-bold text-amber-400">
                {lastResult.lessonsCount}
              </span>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Synthesized Clusters Table — plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91); living-docs-exempt — table frame swap only */}
      <div className="flex min-h-[460px] flex-1 flex-col">
        <DataScreen
          storageKey="consolidation"
          icon={<Layers className="h-4 w-4" />}
          title={TITLES.consolidation}
          subtitle={t('Tiến trình củng cố nhận thức ngoại tuyến — tự động phát hiện mẫu lặp và đúc kết bài học. Đích: learning/learned.md')}
          unit={t('mẫu lặp')}
          rows={displayClusters}
          rowKey={(r) => r.theme}
          columns={columns}
          chips={chips}
          groupBy={{ key: (r) => r.theme.trim().split(/\s+/)[0] || '—' }}
          onRefresh={onRefreshStatus}
          refreshing={loading}
          empty={
            lastResult
              ? t('Tất cả ký ức đã được củng cố hoàn tất (Không còn mẫu lặp nào tồn đọng).')
              : t('Bấm "Chạy Thử Nghiệm" hoặc "Kích Hoạt Củng Cố Thật" để quét và phát hiện các mẫu lặp nhận thức thực tế.')
          }
          actions={
            providers.length > 0 ? (
              <span className="rounded border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[10px] text-slate-400">
                Runtime: {providers.length} providers ({providers.filter((p) => p.available).length} online)
              </span>
            ) : null
          }
        />
      </div>
    </div>
  );
}
