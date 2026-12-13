// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 27, threshold T72); living-docs-exempt — the wait states of the screens, described in the plan
// What a screen shows while it waits for an answer. The limits are the ones in reports/loading-research.md (Nielsen: under 1 s needs no sign, over 10 s needs a way to stop; NN/g: a skeleton for a screen, not a flash).
import { t } from './i18n/core.ts';

/** Under this a screen shows nothing new. The owner chose 0,1 s (Nielsen's "instant" limit) on 2026-12-06; at 0,3 s a 0,4 s load showed nothing at all. */
export const SHOW_AFTER_MS = 100;
/** From this a skeleton is not enough: the screen names the job, counts seconds and offers to stop. Nielsen's limit for keeping attention. */
export const LONG_AFTER_MS = 10_000;

export type WaitPhase = 'none' | 'skeleton' | 'long';

/** `elapsedMs` is how long the screen has waited, or `null` when it is not waiting. */
export function waitPhase(elapsedMs: number | null): WaitPhase {
  if (elapsedMs === null || elapsedMs < SHOW_AFTER_MS) return 'none';
  return elapsedMs < LONG_AFTER_MS ? 'skeleton' : 'long';
}

/** Whole seconds waited, never negative. */
export function waitSeconds(elapsedMs: number): number {
  return Math.max(0, Math.floor(elapsedMs / 1000));
}

/** The line that says how long the wait is: only what was measured, no percent, no promise. */
export function waitLine(job: string, elapsedMs: number): string {
  const s = waitSeconds(elapsedMs);
  return t('{job}… đã chờ {s} giây', { job, s });
}

/** A newer request replaces an older one: an answer counts only if no request started after it. */
export function isLatest(started: number, current: number): boolean {
  return started === current;
}
