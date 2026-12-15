// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261110-integrate-neural-brain-view
import React, { useState, useEffect, useCallback } from 'react';
import {
  FileText,
  ExternalLink,
  Copy,
  Check,
  BookOpen,
  BarChart3,
  X,
  Maximize2,
  Minimize2,
  Search,
  Monitor,
  Smartphone,
  Compass
} from 'lucide-react';
import { Badge } from '../components/ui/badge';
import { t, getLang } from '../lib/i18n/core.ts';
import { cn } from '../lib/utils';
import type { SearchResult } from './SpotlightView';
import type { TemporalFact } from './FactsView';
import { KnowledgeFlowCanvas, type FlowDocItem } from '../components/flow/KnowledgeFlowCanvas';
import { NotesTreeView } from '../components/NotesTreeView'; // plan-exempt — plans/261211-notes-map-redesign/plan.md (Phase 2)
import { RichMarkdownReader } from '../components/ui/RichMarkdownReader';
import { callApi } from '../lib/api';

interface BrainData {
  own_vault?: boolean;
  docs: Array<{ id: string; title: string; path: string; room: string }>;
  stats: {
    files: number;
    problems: { total: number; with_projects_and_events: number; specific_project: number; specific_event: number } | null;
    hygiene: { audited_at: string | null; files_scanned: number | null; active: number | null; disputed: number | null; stale: number | null; dead_dependencies: number | null } | null;
  };
}

/** A number for a card; a number that is not known shows a dash, never a made-up value. */
const fmt = (n: number | null | undefined): string => (n == null ? '—' : n.toLocaleString(getLang() === 'en' ? 'en-US' : 'vi-VN'));

export interface NeuralBrainViewProps {
  searchResults: SearchResult[];
  facts: TemporalFact[];
  selectedNote?: SearchResult | null;
  noteContent?: string;
  noteLoading?: boolean;
  /** Opens the note in the person's editor. Left out in the engine app, which has no route for it: the button is not drawn. */
  onOpenExternal?: (path: string) => void;
  onSelectSearchResult?: (note: SearchResult) => void;
  searchQuery?: string;
  onSearchQueryChange?: (q: string) => void;
  /** The server has the model consolidation (the private app): only then the page asks for the dreaming status. */
  dreaming?: boolean;
}


export function NeuralBrainView({
  searchResults = [],
  facts = [],
  selectedNote = null,
  noteContent = '',
  noteLoading = false,
  onOpenExternal,
  onSelectSearchResult,
  searchQuery = '',
  onSearchQueryChange,
  dreaming = false
}: NeuralBrainViewProps) {
  const [selectedDoc, setSelectedDoc] = useState<FlowDocItem | null>(() => ({
    id: 'root-guide-index',
    title: t('00-guide-index.md (Bản Đồ Nhận Thức)'),
    path: 'knowledge/00-guide-index.md',
    room: 'knowledge'
  }));

  const [showLeftStats, setShowLeftStats] = useState<boolean>(false);
  const [showRightDock, setShowRightDock] = useState<boolean>(true);
  const [isMaximized, setIsMaximized] = useState<boolean>(false);
  const [dockWidth, setDockWidth] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('mg-dock-width');
      return saved ? Math.min(Math.max(Number(saved), 280), 800) : 380;
    } catch {
      return 380;
    }
  });

  const [localFilterQuery, setLocalFilterQuery] = useState<string>('');
  const activeQuery = searchQuery || localFilterQuery;
  const [flowLayoutMode, setFlowLayoutMode] = useState<'desktop' | 'mobile'>('desktop');
  const [flowResetTrigger, setFlowResetTrigger] = useState<number>(0);
  const [copied, setCopied] = useState<boolean>(false);
  const [activeRightTab, setActiveRightTab] = useState<'inspector' | 'citations'>('inspector');

  // plan-exempt — plans/261125-mg-intake-recall-polish/plan.md (stream C3b). The note list and the numbers of the cards are read from the vault, not typed into the code.
  const [brain, setBrain] = useState<BrainData | null>(null);
  const [brainError, setBrainError] = useState<string | null>(null);
  const [dreamingStatus, setDreamingStatus] = useState<string | null>(null);
  // The engine app's vault is the person's own folders: the server says so, and the private repository's hub, example citations and first note are not shown.
  const ownVault = brain?.own_vault === true;
  useEffect(() => {
    callApi<BrainData>('/api/brain')
      .then((data) => {
        setBrain(data);
        if (data.own_vault) setSelectedDoc(null);
      })
      .catch((err: unknown) => setBrainError(err instanceof Error ? err.message : String(err)));
  }, []);
  // plan-exempt — plans/261214-engine-app-small-fixes/plan.md (F8c): the engine app has no dreaming route, so it is asked only when the server said it has the part
  useEffect(() => {
    if (!dreaming) return;
    callApi<{ status?: string }>('/api/dreaming/status')
      .then((d) => setDreamingStatus(d.status ?? null))
      .catch(() => setDreamingStatus(null));
  }, [dreaming]);
  const problems = brain?.stats.problems;
  const hygieneStats = brain?.stats.hygiene ?? null;

  // Tracker-style Resizable Splitter
  const handleStartResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const onMouseMove = (moveEvent: MouseEvent) => {
      const newWidth = Math.round(Math.max(280, Math.min(window.innerWidth - 320, window.innerWidth - moveEvent.clientX)));
      setDockWidth(newWidth);
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('mg-dock-width', String(dockWidth));
    } catch {}
  }, [dockWidth]);
  useEffect(() => {
    if (selectedNote) {
      setSelectedDoc({
        id: selectedNote.drawer_id || selectedNote.source_path,
        title: selectedNote.title,
        path: selectedNote.source_path,
        room: selectedNote.room,
        snippet: selectedNote.snippet
      });
      setShowRightDock(true);
    }
  }, [selectedNote]);

  // Handle document selection from flow canvas
  const handleSelectFlowDoc = useCallback((doc: FlowDocItem) => {
    setSelectedDoc(doc);
    setShowRightDock(true);
    setActiveRightTab('inspector');
    if (onSelectSearchResult) {
      onSelectSearchResult({
        drawer_id: doc.id,
        title: doc.title,
        wing: 'MemoryGrid',
        room: doc.room,
        snippet: doc.snippet ?? '',
        source_path: doc.path, // relative to the vault: the backend joins it to the vault root
        source_file: doc.path.split('/').pop() || doc.title
      });
    }
  }, [onSelectSearchResult]);

  const handleCopyPath = () => {
    if (!selectedDoc) return;
    navigator.clipboard.writeText(selectedDoc.path);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const isDockMaximized = showRightDock && isMaximized;

  return (
    <div className="flex-1 flex overflow-hidden relative">
      {/* Left Column: Real Cognition & Health HUD (Collapsible) */}
      {showLeftStats && !isDockMaximized && (
        <div className="w-52 xl:w-56 shrink-0 border-r border-white/[0.08] bg-[#02040a]/95 p-3 flex flex-col gap-2.5 overflow-y-auto z-20 animate-in slide-in-from-left duration-200">
          <div className="flex items-center justify-between text-[10px] font-bold tracking-wider text-slate-500 uppercase pb-1 border-b border-white/[0.06]">
            <span>{t('Trung Tâm Nhận Thức')}</span>
            <button
              onClick={() => setShowLeftStats(false)}
              className="text-slate-500 hover:text-white p-0.5 rounded transition-colors"
              title={t('Đóng bảng thống kê')}
            >
              <X className="h-3 w-3" />
            </button>
          </div>

          {/* Thẻ 1: Ghi chú problem đã có dự án và sự kiện (plan 261125, luồng B). Kho của người dùng engine không có ghi chú loại này: máy chủ trả null thì không vẽ thẻ. */}
          {problems !== null && (
          <div className="rounded-md border border-white/[0.05] bg-white/[0.02] p-2.5 flex flex-col gap-1 border-l-2 border-l-cyan-400">
            <span className="text-[10px] font-bold text-cyan-400 uppercase tracking-wider">
              {t('🧠 Ghi Chú Problem')}
            </span>
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-medium text-slate-300">{t('Có dự án + sự kiện')}</span>
              <span className="font-mono text-xs font-bold text-cyan-400">{fmt(problems?.with_projects_and_events)} / {fmt(problems?.total)}</span>
            </div>
            <div className="flex items-baseline justify-between text-[11px] text-slate-400">
              <span>{t('Dự án cụ thể')}</span>
              <span className="font-mono font-semibold text-amber-400">{fmt(problems?.specific_project)}</span>
            </div>
            <div className="flex items-baseline justify-between text-[11px] text-slate-400">
              <span>{t('Sự kiện cụ thể')}</span>
              <span className="font-mono font-semibold text-emerald-400">{fmt(problems?.specific_event)}</span>
            </div>
          </div>
          )}

          {/* Thẻ 2: Vệ Sinh & Rủi Ro Vault (số của lần quét gần nhất, kèm giờ quét) */}
          <div className="rounded-md border border-white/[0.05] bg-white/[0.02] p-2.5 flex flex-col gap-1 border-l-2 border-l-amber-400">
            <span className="text-[10px] font-bold text-amber-400 uppercase tracking-wider">
              {t('🛡️ Chăm sóc ghi chú')}
            </span>
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-medium text-slate-300">{t('Ghi Chú Trong Vault')}</span>
              <span className="font-mono text-xs font-bold text-slate-200">{fmt(brain?.stats.files)}</span>
            </div>
            {hygieneStats ? (
              <>
                <div className="flex items-baseline justify-between text-[11px] text-slate-400">
                  <span className="text-emerald-400">{fmt(hygieneStats.active)} Active</span>
                  <span className="text-amber-400">{fmt(hygieneStats.disputed)} Disputed</span>
                </div>
                <span className="text-[10px] text-rose-400 font-mono">{fmt(hygieneStats.dead_dependencies)} Dead Dependencies</span>
                <span className="text-[10px] text-slate-500 font-mono">{t('Quét lúc {date}', { date: hygieneStats.audited_at ? new Date(hygieneStats.audited_at).toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'vi-VN') : '—' })}</span>
              </>
            ) : (
              <span className="text-[10px] text-slate-500">{t('Chưa có báo cáo quét vệ sinh')}</span>
            )}
          </div>

          {/* Thẻ 3: Trí Nhớ Thời Gian & Giấc Mơ */}
          <div className="rounded-md border border-white/[0.05] bg-white/[0.02] p-2.5 flex flex-col gap-1 border-l-2 border-l-purple-400">
            <span className="text-[10px] font-bold text-purple-400 uppercase tracking-wider">
              {t('⏳ Trí Nhớ & Sự Thật')}
            </span>
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-medium text-slate-300">{t('Sự thật')}</span>
              <span className="font-mono text-xs font-bold text-cyan-400">{facts.length}</span>
            </div>
            <div className="flex items-baseline justify-between text-[11px] text-slate-400">
              <span>Dreaming Worker</span>
              <span className="font-mono font-semibold text-emerald-400">{dreamingStatus ?? '—'}</span>
            </div>
          </div>
        </div>
      )}

      {/* Center Stage: Knowledge Flow (Hidden completely when dock is maximized) */}
      {!isDockMaximized && (
        <div className="flex-1 relative flex flex-col bg-[#050811] min-w-0 overflow-hidden">
          {/* Top HUD Stage Bar (Unified, Clean, Single Row Header) */}
          <div className="absolute top-2.5 left-7 right-3 flex items-center justify-between z-20 pointer-events-none gap-2">
            {/* Left Controls */}
            <div className="flex items-center gap-1.5 pointer-events-auto">
              <button
                onClick={() => setShowLeftStats(!showLeftStats)}
                className={cn(
                  'px-2 py-1 rounded text-xs border flex items-center gap-1 transition-colors',
                  showLeftStats
                    ? 'bg-sky-500/20 border-sky-400/50 text-sky-300 font-semibold shadow-sm'
                    : 'bg-black/60 border-white/10 text-slate-400 hover:text-white backdrop-blur-md'
                )}
                title={t('Bật/Tắt Cột Thống Kê Nhận Thức')}
              >
                <BarChart3 className="h-3.5 w-3.5 text-sky-400" />
                <span className="hidden sm:inline">{t('Thống Kê')}</span>
              </button>
              {searchQuery && !ownVault && ( // plan-exempt — plans/261211-notes-map-redesign/plan.md (Phase 3c): the tree has its own filter, the top box is a note search
                <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-300 font-mono text-[10.5px] ml-1">
                  <span>{t('Đang lọc: "{query}"', { query: searchQuery })}</span>
                  <button
                    onClick={() => onSearchQueryChange?.('')}
                    className="hover:text-white ml-0.5"
                    title={t('Xóa bộ lọc')}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
            {/* Right Controls */}
            <div className="flex items-center gap-1.5 pointer-events-auto">

              {/* The tree of the engine app has no desktop/mobile layouts: those two buttons belong to the old graph only */}
              {!ownVault && (
              <div className="flex items-center bg-[#0b1329] border border-white/15 rounded p-0.5 shadow-md">
                <button
                  onClick={() => setFlowLayoutMode('desktop')}
                  className={cn(
                    'px-2 py-0.5 rounded font-mono text-[10px] transition-colors flex items-center gap-1',
                    flowLayoutMode === 'desktop' ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40 font-bold' : 'text-slate-400 hover:text-slate-200'
                  )}
                >
                  <Monitor className="h-3 w-3" />
                  <span className="hidden sm:inline">Desktop</span>
                </button>
                <button
                  onClick={() => setFlowLayoutMode('mobile')}
                  className={cn(
                    'px-2 py-0.5 rounded font-mono text-[10px] transition-colors flex items-center gap-1',
                    flowLayoutMode === 'mobile' ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40 font-bold' : 'text-slate-400 hover:text-slate-200'
                  )}
                >
                  <Smartphone className="h-3 w-3" />
                  <span className="hidden sm:inline">Mobile</span>
                </button>
              </div>
              )}

              <button
                onClick={() => {
                  if (showRightDock) {
                    setShowRightDock(false);
                    setIsMaximized(false);
                  } else {
                    setShowRightDock(true);
                  }
                }}
                className={cn(
                  'px-2 py-1 rounded text-xs border flex items-center gap-1 transition-colors',
                  showRightDock
                    ? 'bg-sky-500/20 border-sky-400/50 text-sky-300 font-semibold shadow-sm'
                    : 'bg-black/60 border-white/10 text-slate-400 hover:text-white backdrop-blur-md'
                )}
                title={t('Bật/Tắt Khung Đọc Tri Thức')}
              >
                <BookOpen className="h-3.5 w-3.5 text-sky-400" />
                <span className="hidden sm:inline">{t('Tri Thức')}</span>
              </button>
            </div>
          </div>

          {/* Flow Canvas: the note list is read from the vault when the tab opens */}
          {brain ? (
            ownVault ? (
              <NotesTreeView // plan-exempt — plans/261211-notes-map-redesign/plan.md (Phase 3d, T320)
                catalog={brain.docs}
                selectedPath={showRightDock ? selectedDoc?.path : undefined}
                onSelectNote={(d) => handleSelectFlowDoc({ id: d.id, title: d.title, path: d.path, room: d.room })}
              />
            ) : (
              <KnowledgeFlowCanvas
                catalog={brain.docs}
                onSelectDoc={handleSelectFlowDoc}
                selectedDocPath={selectedDoc?.path}
                filterQuery={activeQuery}
                mode={flowLayoutMode}
                resetTrigger={flowResetTrigger}
                ownVault={ownVault}
              />
            )
          ) : (
            <div className="flex-1 flex items-center justify-center text-xs text-slate-400 px-6 text-center">
              {brainError ? t('Không đọc được vault: {error}', { error: brainError }) : t('Đang đọc vault...')}
            </div>
          )}
        </div>
      )}
      {/* Right Column: Knowledge Dock (Collapsible, Resizable & Maximize-Ready) */}
      {showRightDock && (
        <div
          className={cn(
            "border-l border-white/[0.08] bg-[#02040a] flex flex-col z-20 shadow-2xl overflow-hidden select-text",
            isDockMaximized ? "flex-1 w-full" : "relative shrink-0 animate-in slide-in-from-right duration-200"
          )}
          style={{ width: isDockMaximized ? '100%' : `${dockWidth}px` }}
        >
          {/* Draggable Splitter Divider */}
          {!isDockMaximized && (
            <div
              onMouseDown={handleStartResize}
              onDoubleClick={() => setDockWidth((prev) => (prev > 450 ? 350 : 560))}
              className="absolute top-0 bottom-0 left-0 w-2.5 cursor-col-resize hover:bg-sky-500/30 active:bg-sky-500/50 z-30 flex items-center justify-center transition-colors group -translate-x-1 select-none"
              title={t('Kéo sang trái để mở rộng, kéo sang phải để thu hẹp (Nhấp đúp để đổi kích thước nhanh 350px ⟷ 560px)')}
            >
              <div className="w-0.5 h-10 rounded-full bg-slate-600 group-hover:bg-sky-400 group-active:bg-sky-300 transition-colors" />
            </div>
          )}

          {/* Tabs Bar */}
          <div className="flex border-b border-white/[0.08] bg-white/[0.02] items-center">
            <button
              onClick={() => setActiveRightTab('inspector')}
              className={cn(
                'flex-1 py-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors border-b-2',
                activeRightTab === 'inspector'
                  ? 'text-sky-400 border-sky-400 bg-sky-500/[0.05]'
                  : 'text-slate-400 border-transparent hover:text-slate-200'
              )}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>{t('NỘI DUNG NODE')}</span>
            </button>
            {!ownVault && (
            <button
              onClick={() => setActiveRightTab('citations')}
              className={cn(
                'flex-1 py-2 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors border-b-2',
                activeRightTab === 'citations'
                  ? 'text-sky-400 border-sky-400 bg-sky-500/[0.05]'
                  : 'text-slate-400 border-transparent hover:text-slate-200'
              )}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>{t('DẪN NGUỒN')}</span>
            </button>
            )}

            {/* Maximize / Restore Button */}
            <button
              onClick={() => setIsMaximized(!isMaximized)}
              className="px-2.5 py-2 text-slate-400 hover:text-white border-l border-white/[0.06] transition-colors"
              title={isDockMaximized ? t('Thu nhỏ lại kích thước trước') : t('Phóng to toàn khung đọc')}
            >
              {isDockMaximized ? (
                <Minimize2 className="h-3.5 w-3.5 text-sky-400" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>

            {/* Close Button */}
            <button
              onClick={() => {
                setShowRightDock(false);
                setIsMaximized(false);
              }}
              className="px-2.5 py-2 text-slate-500 hover:text-white border-l border-white/[0.06] transition-colors"
              title={t('Đóng khung đọc')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Tab 1: Node Inspector with RichMarkdownReader */}
          {activeRightTab === 'inspector' && (
            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3.5">
              {selectedDoc ? (
                <>
                  <div className="flex flex-col gap-1.5 pb-2.5 border-b border-white/[0.08]">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-100 leading-snug">{selectedDoc.title}</h3>
                      <Badge variant="outline" className="text-[10px] uppercase font-mono shrink-0">
                        {selectedDoc.room}
                      </Badge>
                    </div>
                    <span className="font-mono text-[11px] text-sky-400 bg-sky-500/10 border border-sky-500/20 rounded px-1.5 py-0.5 break-all">
                      {selectedDoc.path}
                    </span>
                  </div>

                  {/* Document Reader with RichMarkdownReader */}
                  <div className={cn(
                    "rounded-md border border-white/[0.06] bg-white/[0.02] p-3.5 flex flex-col gap-2 overflow-y-auto",
                    isDockMaximized ? "flex-1 min-h-[420px]" : "min-h-[220px] max-h-[480px]"
                  )}>
                    {noteLoading ? (
                      <div className="flex flex-col gap-2 py-4">
                        <div className="h-3 w-3/4 rounded bg-white/[0.06] animate-pulse" />
                        <div className="h-3 w-full rounded bg-white/[0.04] animate-pulse" />
                        <div className="h-3 w-5/6 rounded bg-white/[0.04] animate-pulse" />
                        <div className="h-3 w-2/3 rounded bg-white/[0.06] animate-pulse" />
                      </div>
                    ) : (
                      <RichMarkdownReader content={noteContent || selectedDoc.snippet || t('Tài liệu chưa có nội dung.')} />
                    )}
                  </div>

                  {/* Bottom Actions */}
                  <div className="flex items-center gap-2 pt-2 border-t border-white/[0.06] mt-auto">
                    {onOpenExternal && (
                    <button
                      onClick={() => onOpenExternal(selectedDoc.path)}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs transition-colors shadow-sm"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>{t('Mở Toàn Bộ File')}</span>
                    </button>
                    )}
                    <button
                      onClick={handleCopyPath}
                      className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 font-mono text-xs border border-white/[0.08] transition-colors"
                    >
                      {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copied ? t('Đã Chép') : t('Chép Path')}</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center justify-center py-20 text-center text-slate-500 gap-2">
                  <Compass className="h-8 w-8 stroke-1 text-slate-600 animate-spin-slow" />
                  <p className="text-xs">{t('Chọn một tệp trên sơ đồ để xem toàn văn.')}</p>
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Citations */}
          {activeRightTab === 'citations' && !ownVault && (
            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider font-mono">
                {t('Khớp Nối Nhận Thức (Synapses)')}
              </span>
              <div className="flex flex-col gap-1.5">
                <div className="rounded border border-white/[0.06] bg-white/[0.02] p-2 text-[11px] font-mono text-slate-300 flex items-center justify-between">
                  <span>{t('→ 00-guide-index.md (Bản đồ tri thức)')}</span>
                  <span className="text-sky-400">Root</span>
                </div>
                <div className="rounded border border-white/[0.06] bg-white/[0.02] p-2 text-[11px] font-mono text-slate-300 flex items-center justify-between">
                  <span>→ Clean Architecture Standards</span>
                  <span className="text-amber-400">Decisions</span>
                </div>
                <div className="rounded border border-white/[0.06] bg-white/[0.02] p-2 text-[11px] font-mono text-slate-300 flex items-center justify-between">
                  <span>{t('→ Sự thật')}</span>
                  <span className="text-emerald-400">Facts</span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
