// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 27, thresholds T72 and T73); living-docs-exempt — the shared wait states, described in the plan
import { useEffect, useState, type ReactNode } from 'react';
import { waitLine, waitPhase, type WaitPhase } from '../../lib/loading';
import { t } from '../../lib/i18n/core.ts';

/** How long `loading` has been true, in ms, or `null` while it is false. Ticks ten times a second only while waiting, so the 0,1 s limit is reached at about 0,1 s and not at the next slow tick. */
export function useWaited(loading: boolean): number | null {
  const [elapsed, setElapsed] = useState<number | null>(null);
  useEffect(() => {
    if (!loading) {
      setElapsed(null);
      return;
    }
    const start = Date.now();
    setElapsed(0);
    const id = setInterval(() => setElapsed(Date.now() - start), 100);
    return () => clearInterval(id);
  }, [loading]);
  return loading ? (elapsed ?? 0) : null;
}

/** The phase of the wait (`none`, `skeleton`, `long`) and the milliseconds waited. A screen that keeps its old content while `phase` is `none` does not flash. */
export function useWaitPhase(loading: boolean): { phase: WaitPhase; elapsed: number } {
  const elapsed = useWaited(loading);
  return { phase: waitPhase(elapsed), elapsed: elapsed ?? 0 };
}

const pulse = 'animate-pulse motion-reduce:animate-none';

/** Rows shaped like the rows of the table that will come, so the screen does not jump when the answer arrives. It fills the room its parent gives it (the rows past the edge are clipped), so the whole screen shows that it is waiting, not one corner. */
export function Skeleton({ label = t('Đang tải') }: { label?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="flex h-full min-h-0 flex-1 flex-col gap-2 overflow-hidden">
      <span className="sr-only">{label}</span>
      <div className={`h-3 w-1/4 rounded bg-white/[0.14] ${pulse}`} />
      {Array.from({ length: 30 }, (_, i) => (
        <div key={i} className={`flex items-center gap-3 rounded border border-white/[0.09] bg-white/[0.05] px-3 py-2.5 ${pulse}`}>
          <div className="h-3 w-3.5 rounded-sm bg-white/[0.14]" />
          <div className="h-3 flex-[1.6] rounded bg-white/[0.14]" />
          <div className="h-3 w-14 rounded bg-white/[0.11]" />
          <div className="h-3 flex-1 rounded bg-white/[0.09]" />
        </div>
      ))}
    </div>
  );
}

/** The wait of more than 10 s: the name of the job, the seconds waited, a bar that says "not done" without pretending to know how much is left, and a way to stop. */
export function WaitPanel({ job, elapsed, onStop, compact = false }: { job: string; elapsed: number; onStop?: () => void; compact?: boolean }) {
  return (
    <div role="status" aria-live="polite" className={`rounded-lg border border-sky-500/20 bg-sky-500/[0.06] text-xs text-sky-200 ${compact ? 'px-3 py-2' : 'p-4'}`}>
      <div className="flex items-center gap-3">
        <span className="flex-1">{waitLine(job, elapsed)}</span>
        {onStop && (
          <button type="button" onClick={onStop} className="rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10">
            {t('Dừng')}
          </button>
        )}
      </div>
      <div className="mt-2 h-1 overflow-hidden rounded bg-white/10" aria-hidden="true">
        <div className={`h-1 w-1/3 rounded bg-sky-400 ${pulse}`} />
      </div>
      {!compact && <p className="mt-2 text-[11px] text-sky-200/70">{t('Việc này có thể mất tới vài chục giây với kho lớn. Bạn có thể sang màn khác; quay lại sẽ phải chờ lại.')}</p>}
    </div>
  );
}
/** The long wait in the middle of the room it has, not at the top edge. */
export function WaitCenter({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-1 items-center justify-center p-6">
      <div className="w-full max-w-xl">{children}</div>
    </div>
  );
}

/** Nothing for a short wait, a skeleton for a medium one, the panel for a long one. `cover` lays it over the whole screen (a screen whose root is `relative`): used where the screen is a stack of blocks and the wait must not sit in one of them. The caller draws its content when `useWaitPhase` says `none`, or when it is not loading. */
export function Waiting({ loading, job, onStop, cover = false }: { loading: boolean; job: string; onStop?: () => void; cover?: boolean }) {
  const { phase, elapsed } = useWaitPhase(loading);
  if (phase === 'none') return null;
  const body = phase === 'skeleton' ? <Skeleton label={job} /> : <WaitCenter><WaitPanel job={job} elapsed={elapsed} onStop={onStop} /></WaitCenter>;
  // plan-exempt — plans/261218-skeleton-fix/plan.md (Phase 1): z-20, not z-10: the sticky header of a table is z-10 and came later in the page, so it showed through the cover (2026-12-18 screenshot of Note care while loading).
  return cover ? <div className="absolute inset-0 z-20 flex flex-col overflow-hidden bg-[#060911] p-5">{body}</div> : body;
}
