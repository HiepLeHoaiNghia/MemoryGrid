// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 21, threshold T44); living-docs-exempt — the Notes screen of the engine app, described in the plan
import { useState, type ReactNode } from 'react';
import { PenLine, X } from 'lucide-react';
import { cn } from '../lib/utils';
import { NewNoteView } from './DailyViews';
import { t } from '../lib/i18n/core.ts';

export type NotesMode = 'map' | 'find';

/** Round g5, N-1 = A: the map is the first card and the one that opens. The recent notes are not a card: they are listed on the search card while the box is empty (E-1 = B, with the owner's note). */
const MODES: { id: NotesMode; label: string }[] = [
  { id: 'map', label: t('Bản đồ') },
  { id: 'find', label: t('Tìm') },
];

export interface NotesScreenProps {
  mode: NotesMode;
  onModeChange: (mode: NotesMode) => void;
  /** The two ways to look at the notes. Each is an existing view; the screen only chooses which one is drawn. */
  find: ReactNode;
  map: ReactNode;
}

/** One screen for the notes: the map, the search (with the recent notes), and a drawer to write a note. */
export function NotesScreen({ mode, onModeChange, find, map }: NotesScreenProps) {
  const [writing, setWriting] = useState(false);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-3 border-b border-white/[0.08] bg-[#090d16]/60 px-4">
        <div role="tablist" aria-label={t('Cách xem ghi chú')} className="flex gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={mode === m.id}
              onClick={() => onModeChange(m.id)}
              className={cn(
                'rounded px-3 py-1 text-xs transition-colors',
                mode === m.id ? 'bg-sky-500/15 font-semibold text-sky-300' : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setWriting((w) => !w)}
          aria-pressed={writing}
          className={cn(
            'ml-auto flex items-center gap-1.5 rounded-md border px-3 py-1 text-xs transition-colors',
            writing ? 'border-sky-500/40 bg-sky-500/15 text-sky-300' : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
          )}
        >
          <PenLine className="h-3.5 w-3.5" />
          {t('Viết ghi chú')}
        </button>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1">
          {mode === 'find' && find}
          {mode === 'map' && map}
        </div>
        {writing && (
          <aside aria-label={t('Viết ghi chú')} className="flex w-96 shrink-0 flex-col border-l border-white/[0.08] bg-[#090d16]">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-2">
              <span className="text-xs font-semibold text-slate-200">{t('Viết ghi chú')}</span>
              <button type="button" onClick={() => setWriting(false)} className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white" title={t('Đóng ngăn viết')}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <NewNoteView />
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
