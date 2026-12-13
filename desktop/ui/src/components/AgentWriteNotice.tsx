// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 51, thresholds T144 and T145); living-docs-exempt — a component of the app shell, described in the plan
import { useEffect, useRef, useState } from 'react';
import { t } from '../lib/i18n/core.ts';
import { callApi } from '../lib/api';
import { newWrites, noticeFor, seenAfter, type AgentWriteState } from '../lib/agent-write';

const EVERY_MS = 8000;

/**
 * Tells the person when an agent applied a change through the MCP tools. It looks at `GET /api/agent-write` every few seconds while the window is shown. The first look only sets a
 * mark (it does not announce what happened before); after that a newer entry shows one small notice in the app: no sound, no focus, no system notification. The page being looked at
 * does not change by itself (the person may be in the middle of choosing notes), so the notice offers "Làm mới trang này".
 */
export function AgentWriteNotice({ onRefresh }: { onRefresh: () => void }) {
  const seen = useRef<string | null>(null);
  const failures = useRef(0);
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const look = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const state = await callApi<AgentWriteState>('/api/agent-write');
        if (!alive) return;
        failures.current = 0;
        const fresh = newWrites(state.recent, seen.current);
        seen.current = seenAfter(state.recent, seen.current ?? new Date().toISOString());
        const said = noticeFor(fresh);
        if (said) setText(said);
      } catch {
        failures.current += 1; // the next look tries again; a notice that cannot be fetched is not worth a second notice about itself
      }
    };
    void look();
    const timer = setInterval(() => void look(), EVERY_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (!text) return null;
  return (
    <div role="status" aria-label={t('Trợ lý vừa ghi')} data-failures={failures.current} className="fixed bottom-20 right-6 z-50 flex max-w-md items-start gap-3 rounded-lg border border-amber-500/40 bg-slate-900/95 px-3.5 py-2.5 text-xs text-slate-100 shadow-xl backdrop-blur-md">
      <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-amber-400" />
      <div className="flex flex-col gap-1.5">
        <span className="font-semibold text-amber-300">{text}</span>
        <span className="text-[11px] text-slate-400">{t('Trang đang mở có thể chưa thấy thay đổi này.')}</span>
        <div className="flex gap-2">
          <button
            type="button"
            className="rounded-md border border-white/15 px-2 py-1 text-[11px] text-slate-100 hover:bg-white/10"
            onClick={() => {
              onRefresh();
              setText(null);
            }}
          >
            {t('Làm mới trang này')}
          </button>
          <button type="button" className="rounded-md px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200" onClick={() => setText(null)}>
            {t('Bỏ qua')}
          </button>
        </div>
      </div>
    </div>
  );
}
