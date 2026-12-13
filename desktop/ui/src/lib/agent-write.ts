// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, threshold T140); living-docs-exempt — a pure helper of the Agent integration screen, described in the plan
//
// What the "agents may write" card says and does for a state of the flag. Pure, so a test checks the words without a window.

import { t, tn, getLang } from './i18n/core.ts';

/** One change an agent applied, as `mg memory agent-write status --json` lists it (newest first). */
export interface AgentWriteEntry {
  ts: string;
  tool: string;
  what: string;
  undo: string;
  detail: { n: number; ids: string[] } | null;
}

export interface AgentWriteState {
  on: boolean;
  recent?: AgentWriteEntry[];
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 51, threshold T144): tell the person when an agent applied a change.
/** The entries newer than `seen` (an ISO time), newest first. With no `seen` yet (the first look) nothing is new: the app does not announce what happened before it was looked at. */
export function newWrites(recent: AgentWriteEntry[] | undefined, seen: string | null): AgentWriteEntry[] {
  if (seen === null || !recent) return [];
  return recent.filter((e) => Date.parse(e.ts) > Date.parse(seen));
}

/** The time to remember after a look: the newest entry, or `fallback` when the log is empty (so the next entry is new). */
export function seenAfter(recent: AgentWriteEntry[] | undefined, fallback: string): string {
  return recent && recent.length ? recent[0].ts : fallback;
}

const clock = (ts: string) => new Date(ts).toLocaleTimeString(getLang() === 'en' ? 'en-GB' : 'vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });

/** One sentence about one change, in the words of the screens. */
export function noticeText(e: AgentWriteEntry): string {
  const n = e.detail?.n ?? 0;
  const ids = e.detail?.ids.join(', ') ?? '';
  const when = clock(e.ts);
  switch (e.tool) {
    case 'mg_review_renew': return tn(n, 'Trợ lý vừa gia hạn {n} ghi chú cũ lúc {when}.', 'The assistant just renewed {n} old note at {when}.', 'The assistant just renewed {n} old notes at {when}.', { when });
    case 'mg_review_undo': return tn(n, 'Trợ lý vừa trả lại ngày sửa của {n} ghi chú lúc {when}.', 'The assistant just restored the edit date of {n} note at {when}.', 'The assistant just restored the edit date of {n} notes at {when}.', { when });
    case 'mg_brain_preset_add': return t('Trợ lý vừa bật bộ chức năng {ids} lúc {when}.', { ids, when });
    case 'mg_brain_preset_remove': return t('Trợ lý vừa tắt bộ chức năng {ids} lúc {when}.', { ids, when });
    case 'mg_brain_undo': return t('Trợ lý vừa hoàn tác thay đổi bộ chức năng gần nhất lúc {when}.', { when });
    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 53, T149): the four more write tools, each with its own sentence
    case 'mg_import': return tn(n, 'Trợ lý vừa nhập {n} tệp vào kho lúc {when}.', 'The assistant just imported {n} file into the vault at {when}.', 'The assistant just imported {n} files into the vault at {when}.', { when });
    case 'mg_source_map': return e.detail?.ids[2] === 'remove'
      ? t('Trợ lý vừa gỡ mã {scope} khỏi dự án {project} lúc {when}.', { scope: e.detail.ids[0] ?? '', project: e.detail.ids[1] ?? '', when })
      : t('Trợ lý vừa đặt mã {scope} vào dự án {project} lúc {when}.', { scope: e.detail?.ids[0] ?? '', project: e.detail?.ids[1] ?? '', when });
    case 'mg_features_add': return t('Trợ lý vừa thêm chức năng {id} của bạn lúc {when}.', { id: e.detail?.ids[0] ?? '', when });
    case 'mg_skill_eval': return t('Trợ lý vừa đo kỹ năng {id} lúc {when}.', { id: e.detail?.ids[0] ?? '', when });
    case 'mg_progress_add': return t('Trợ lý vừa ghi một dòng tiến độ vào {id} lúc {when}.', { id: e.detail?.ids[0] ?? '', when }); // plan-exempt — plans/261208-progress-log/plan.md (Phase 1, T164)
    default: return t('Trợ lý vừa đổi dữ liệu lúc {when}.', { when });
  }
}

/** What the notice says for several new entries: the newest one, and how many there are. */
export function noticeFor(fresh: AgentWriteEntry[]): string | null {
  if (fresh.length === 0) return null;
  return fresh.length === 1 ? noticeText(fresh[0]) : `${noticeText(fresh[0])} ${tn(fresh.length - 1, '(và {n} thay đổi trước đó)', '(and {n} earlier change)', '(and {n} earlier changes)')}`;
}

export interface AgentWriteCard {
  /** The badge text. */
  label: string;
  tone: 'success' | 'neutral';
  /** What the one button says and what it sets: pressing it asks for `next`. */
  button: string;
  next: boolean;
  /** One sentence about what is true now. */
  now: string;
}

/** The limit is part of the card on purpose: the flag stops an agent that only has MCP, not an agent that has a shell. */
export const LIMIT = t('Công tắc này chỉ chặn trợ lý chỉ có MCP. Trợ lý có dòng lệnh (shell) vẫn chạy được mg … --apply, như trước nay.');

/** `null` is "not known yet" (loading or the call failed): the card must not claim on or off. */
export function agentWriteCard(state: AgentWriteState | null): AgentWriteCard | null {
  if (state === null) return null;
  return state.on
    ? { label: t('Đang bật'), tone: 'success', button: t('Tắt'), next: false, now: t('Trợ lý chỉ có MCP được áp dụng thay đổi (gia hạn ghi chú cũ, bật hoặc tắt bộ chức năng, nhập thư mục đã cho phép, gán mã vào dự án, thêm chức năng của bạn, đo kỹ năng). Hai việc đầu có nút hoàn tác; các việc còn lại chỉ thêm hoặc đổi một mục, muốn quay lại thì làm tay.') }
    : { label: t('Đang tắt'), tone: 'neutral', button: t('Bật'), next: true, now: t('Trợ lý chỉ có MCP chỉ xem trước được: công cụ nói "sẽ đổi gì" nhưng không đổi gì.') };
}
