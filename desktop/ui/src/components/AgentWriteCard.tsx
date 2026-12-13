// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, T140) and plans/261210-progress-screen/plan.md (Phase 3, T302 e): the switch "agents may write", moved out of AssistantView so that the progress screen shows the same card and not a copy; living-docs-exempt — a component, described in the plans
import { useCallback, useEffect, useState } from 'react';
import { t } from '../lib/i18n/core.ts';
import { callApi } from '../lib/api';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { agentWriteCard, LIMIT, type AgentWriteState } from '../lib/agent-write';

const card = 'rounded-lg border border-white/10 bg-white/[0.03] p-4';

// the switch "agents may write" (GET and POST /api/agent-write run `mg memory agent-write`).
export function AgentWriteCard() {
  const [state, setState] = useState<AgentWriteState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await callApi<AgentWriteState>('/api/agent-write'));
      setError(null);
    } catch (e) {
      setState(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const card_ = agentWriteCard(state);
  const set = async (on: boolean) => {
    setPending(true);
    try {
      setState(await callApi<AgentWriteState>('/api/agent-write', { method: 'POST', body: { on } }));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(false);
    }
  };

  return (
    <section className={card} aria-label={t('Cho trợ lý ghi qua MCP')}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            {t('Cho trợ lý ghi qua MCP')}
            {card_ && <Badge tone={card_.tone}>{card_.label}</Badge>}
          </h2>
          <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-slate-300">
            {t('Các công cụ MCP của màn hình có 9 việc đổi dữ liệu: gia hạn ghi chú cũ và bật hoặc tắt bộ chức năng (hai việc này có hoàn tác), nhập một thư mục, gán mã vào dự án, thêm chức năng của bạn và đo kỹ năng. Mặc định chúng chỉ xem trước. Chỉ khi anh bật công tắc này, trợ lý mới áp dụng được. Nhập thư mục còn cần anh cho phép từng thư mục: mg memory agent-write roots add <thư mục>. Ví dụ: trợ lý gọi mg_review_renew thấy "sẽ gia hạn 12 ghi chú"; muốn làm thật anh phải bật ở đây trước.')}
          </p>
        </div>
        {card_ && (
          <Button variant={card_.next ? 'secondary' : 'outline'} size="sm" onClick={() => void set(card_.next)} pending={pending}>
            {card_.button}
          </Button>
        )}
      </div>
      {card_ && <p className="mt-2 text-[12px] text-slate-300">{card_.now}</p>}
      {error && (
        <p role="alert" className="mt-2 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
          {error}
        </p>
      )}
      <p className="mt-2 text-[11px] text-slate-500">{LIMIT}</p>
    </section>
  );
}
