// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261109-desktop-ui-raycast-redesign
import React, { useEffect, useState } from 'react';
import { FileText, ExternalLink, Copy, Check, BookOpen } from 'lucide-react';
import { Badge } from '../components/ui/badge';
import { cn } from '../lib/utils';
import { callApi } from '../lib/api';
import { findState, RECENT_SHOWN } from '../lib/find-state'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 25, threshold T62)
import { TITLES } from '../lib/nav';
import { RichMarkdownReader } from '../components/ui/RichMarkdownReader';
import { t, locale } from '../lib/i18n/core.ts';

export interface SearchResult {
  drawer_id: string;
  title: string;
  wing: string;
  room: string;
  snippet: string;
  source_path: string;
  source_file: string;
  depth_tier?: string;
  tier_badge?: string;
}

export interface SpotlightViewProps {
  results: SearchResult[];
  selectedNote: SearchResult | null;
  onSelectNote: (note: SearchResult) => void;
  noteContent: string;
  noteLoading: boolean;
  /** Opens the note in the person's editor. Left out in the engine app, which has no route for it: the buttons are not drawn. */
  onOpenExternal?: (path: string) => void;
  /** What is in the box at the top and whether a search is running: they decide what the empty column says. */
  query: string;
  loading: boolean;
}
export function SpotlightView({
  results,
  selectedNote,
  onSelectNote,
  noteContent,
  noteLoading,
  onOpenExternal,
  query,
  loading,
}: SpotlightViewProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyPath = () => {
    if (!selectedNote) return;
    navigator.clipboard.writeText(selectedNote.source_path);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Group results by category
  const knowledgeResults = results.filter((r) => r.source_path.includes('knowledge/'));
  const decisionResults = results.filter((r) => r.source_path.includes('decisions/'));
  const planResults = results.filter((r) => r.source_path.includes('plans/'));
  const otherResults = results.filter(
    (r) =>
      !r.source_path.includes('knowledge/') &&
      !r.source_path.includes('decisions/') &&
      !r.source_path.includes('plans/')
  );

  const groups = [
    { label: t('Tài Liệu Tri Thức'), items: knowledgeResults },
    { label: t('Quyết Định Kiến Trúc (ADR)'), items: decisionResults },
    { label: t('Kế Hoạch & Nhiệm Vụ (Plans)'), items: planResults },
    { label: t('Tài Liệu Khác'), items: otherResults },
  ].filter((g) => g.items.length > 0);

  const state = findState({ query, loading, count: results.length });
  return (
    <div className="flex flex-1 min-h-0 min-w-0 divide-x divide-white/[0.08]">
      {/* Left Column: Results List (Master) */}
      <div className="flex w-96 shrink-0 flex-col overflow-y-auto bg-[#070b14] p-3 gap-3">

        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            {t('Kết Quả Tìm Kiếm ({n})', { n: results.length })}
          </span>
          <span className="text-[10px] text-slate-500">{TITLES.semantic}</span>
        </div>
        {state === 'empty' && (
          <div className="flex flex-col gap-3 py-4">
            <div className="flex flex-col items-center text-center text-slate-500 gap-2">
              <BookOpen className="h-8 w-8 stroke-1 text-slate-600" />
              <p className="text-xs">{t('Gõ vào ô tìm kiếm ở trên để tìm trong các kho ghi chú. Tìm cả theo nghĩa, không chỉ theo từ.')}</p>
            </div>
            <RecentNotes onPick={onSelectNote} />
          </div>
        )}
        {state === 'searching' && <p className="px-1 py-6 text-center text-xs text-slate-500">{t('Đang tìm…')}</p>}
        {state === 'none' && (
          <div className="flex flex-col items-center justify-center py-16 text-center text-slate-500 gap-2">
            <BookOpen className="h-8 w-8 stroke-1 text-slate-600" />
            <p className="text-xs">{t('Không tìm thấy tài liệu phù hợp trong các kho ghi chú.')}</p>
          </div>
        )}
        {state === 'results' &&
          groups.map((group) => (
            <div key={group.label} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between px-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                <span>{group.label}</span>
                <span>{group.items.length}</span>
              </div>
              <div className="flex flex-col gap-1.5 pt-1">
                {group.items.map((item) => {
                  const isSelected =
                    selectedNote?.source_path === item.source_path ||
                    selectedNote?.drawer_id === item.drawer_id;
                  return (
                    <div
                      key={item.source_path || item.drawer_id}
                      onClick={() => onSelectNote(item)}
                      className={cn(
                        'group flex flex-col gap-1 rounded-md p-2.5 text-left transition-all border cursor-pointer',
                        isSelected
                          ? 'border-sky-500/40 bg-sky-500/10 text-slate-100 shadow-sm'
                          : 'border-transparent bg-white/[0.02] hover:border-white/[0.06] hover:bg-white/[0.04] text-slate-300'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-medium leading-normal truncate group-hover:text-white pt-0.5">
                          {item.title}
                        </span>
                        {item.tier_badge && (
                          <Badge tone="accent" className="shrink-0 text-[9px] px-1 py-0 font-mono">
                            {item.tier_badge.replace(/^[^\w]+/, '')}
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] leading-relaxed text-slate-500 line-clamp-2">
                        {item.snippet}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        }
      </div>

      {/* Right Column: Note Reader (Detail) */}
      <div className="flex flex-1 min-h-0 flex-col bg-[#090d16] overflow-hidden">
        {selectedNote ? (
          <>
            {/* Header info */}
            <div className="flex items-start justify-between border-b border-white/[0.08] p-4 bg-[#0a0f1d]/50">
              <div className="flex flex-col gap-1 min-w-0 pr-4">
                <h2 className="text-base font-semibold text-slate-100 leading-tight">
                  {selectedNote.title}
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                  <span className="font-mono text-slate-400 truncate max-w-md">
                    {selectedNote.source_path}
                  </span>
                  <span>•</span>
                  <span>{t('Phòng:')} <strong className="text-slate-400 font-medium">{selectedNote.room}</strong></span>
                </div>
              </div>

              {/* Action buttons */}
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={handleCopyPath}
                  className="flex h-7 items-center gap-1.5 rounded border border-white/10 bg-white/5 px-2.5 text-xs text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
                  title={t('Sao chép đường dẫn file')}
                >
                  {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  <span>{copied ? t('Đã chép') : t('Sao chép')}</span>
                </button>
                {onOpenExternal && (
                  <button
                    onClick={() => onOpenExternal(selectedNote.source_path)}
                    className="flex h-7 items-center gap-1.5 rounded border border-sky-500/30 bg-sky-500/10 px-2.5 text-xs font-medium text-sky-400 hover:bg-sky-500/20 transition-colors"
                    title={t('Mở tài liệu bằng Editor mặc định')}
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>{t('Mở ngoài')}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Document Content with Rich Markdown Reader */}
            <div className="flex-1 overflow-y-auto p-6 font-sans text-xs leading-relaxed text-slate-300">
              {noteLoading ? (
                <div className="flex h-40 items-center justify-center text-slate-500">
                  <span className="animate-pulse">{t('Đang tải nội dung tài liệu...')}</span>
                </div>
              ) : noteContent ? (
                <RichMarkdownReader content={noteContent} />
              ) : (
                <div className="text-slate-500 italic">
                  {t('Không có nội dung hoặc file không đọc được.')}
                </div>
              )}
            </div>

            {/* Sticky Action Bar under Reader */}
            <div className="flex h-9 shrink-0 items-center justify-between border-t border-white/[0.08] bg-[#070b14] px-4 text-[11px] text-slate-500">
              <div className="flex items-center gap-2">
                <FileText className="h-3.5 w-3.5 text-slate-400" />
                <span className="font-mono text-slate-400">{selectedNote.source_file}</span>
              </div>
              <div className="flex items-center gap-4">
                {onOpenExternal && (
                  <span className="flex items-center gap-1">
                    <kbd className="rounded border border-white/10 bg-white/5 px-1 font-mono text-[10px]">↵</kbd>
                    <span>{t('Mở file')}</span>
                  </span>
                )}
                <span className="flex items-center gap-1">
                  <kbd className="rounded border border-white/10 bg-white/5 px-1 font-mono text-[10px]">⌘C</kbd>
                  <span>{t('Sao chép đường dẫn')}</span>
                </span>
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
            {t('Chọn một tài liệu bên trái để xem nội dung chi tiết.')}
          </div>
        )}
      </div>
    </div>
  );
}

interface RecentNote {
  path: string;
  title: string;
  modified: number;
}

/** The notes changed lately, the same ones the old Recent tab listed. Shown while the search box is empty; a click opens the note in the reader. */
function RecentNotes({ onPick }: { onPick: (note: SearchResult) => void }) {
  const [notes, setNotes] = useState<RecentNote[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    callApi<{ notes: RecentNote[] }>('/api/notes/recent')
      .then((out) => {
        if (live) setNotes(out.notes.slice(0, RECENT_SHOWN));
      })
      .catch((err: unknown) => {
        if (live) setFailed(err instanceof Error ? err.message : String(err));
      });
    return () => {
      live = false;
    };
  }, []);
  if (failed) return <p role="alert" className="px-1 text-[11px] text-red-300">{t('Không đọc được ghi chú gần đây: {error}', { error: failed })}</p>;
  if (!notes || notes.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{t('Ghi chú gần đây')}</div>
      {notes.map((n) => (
        <button
          key={n.path}
          type="button"
          onClick={() => onPick({ drawer_id: n.path, title: n.title, wing: '', room: '', snippet: '', source_path: n.path, source_file: n.path })}
          className="flex flex-col rounded-md border border-transparent bg-white/[0.02] p-2 text-left hover:border-white/[0.06] hover:bg-white/[0.04]"
        >
          <span className="truncate text-xs font-medium text-slate-300">{n.title}</span>
          <span className="truncate text-[10px] text-slate-500">{n.path} · {new Date(n.modified * 1000).toLocaleString(locale())}</span>
        </button>
      ))}
    </div>
  );
}
