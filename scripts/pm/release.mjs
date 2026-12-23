// plan: plans/261219-pm-preset/plan.md (Phase 1, T7)
// living-docs-exempt — internal library of the pm feature group; documented in docs/features/pm/pm-portfolio-digest/feature.md.
//
// The release view of one project: what is ready to ship, what is in flight, what has not started, what is at risk, with a checklist the PM can
// tick. It groups by the status the ticket log gives; the PM still decides what goes into the release. The log does not say WHICH release a
// Resolved ticket shipped in, so `since` (a date) narrows the lists to what moved after the last release, and long lists are cut with a count.
import { buildDigest } from './digest.mjs';

const DAY = 86_400_000;
const CLOSED_LATELY_DAYS = 14;
export const LIST_CAP = 25;

export function buildRelease({ root, now = new Date(), project, milestone = null, since = null }) {
  if (!project) throw new Error('usage: mg pm release <project> [--milestone <name>] [--since <YYYY-MM-DD>]');
  if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error(`bad --since "${since}": use YYYY-MM-DD`);
  const d = buildDigest({ root, now, project });
  const p = d.projects.find((x) => x.project === project);
  if (!p) throw new Error(`unknown project "${project}": no ticket data and no progress line for it (mg pm digest lists the projects)`);
  const mine = p.tickets.filter((t) => (!milestone || t.milestone === milestone) && (!since || (t.lastActivity && t.lastActivity.slice(0, 10) >= since)));
  const by = (pred) => mine.filter(pred);
  const asOf = Date.parse(p.asOf); // the data's own date: with a stale sync, "lately" counts back from it
  const lately = (t) => t.statusClass === 'closed' && t.lastActivity && asOf - Date.parse(t.lastActivity) <= CLOSED_LATELY_DAYS * DAY;
  return {
    project,
    milestone,
    since,
    freshness: d.backlogFreshness.filter((f) => p.prefixes.includes(f.prefix)),
    flags: p.flags,
    ready: by((t) => t.statusClass === 'release-ready'),
    resolved: by((t) => t.statusClass === 'resolved'),
    staged: by((t) => t.statusClass === 'staged'),
    inFlight: by((t) => t.statusClass === 'active' || t.statusClass === 'waiting'),
    notStarted: by((t) => t.statusClass === 'todo'),
    cancelled: by((t) => t.statusClass === 'cancelled'),
    closedLately: by(lately),
    unknown: by((t) => t.statusClass === 'unknown'),
    risks: by((t) => t.flags.some((f) => f.rule === 'overdue' || f.rule === 'stale-active')),
  };
}

const line = (t) => `- ${t.key} ${t.title} — ${t.status}${t.assignee ? `, ${t.assignee}` : ', chưa rõ người làm'}${t.due ? `, hạn ${t.due}` : ''}${t.milestone ? `, mốc ${t.milestone}` : ''}`;
const section = (title, list) => {
  const shown = list.slice(0, LIST_CAP).map(line).join('\n');
  const more = list.length > LIST_CAP ? `\n_... và ${list.length - LIST_CAP} ticket nữa (thêm --since <ngày> hoặc --milestone, hoặc --json để xem đủ)._` : '';
  return `### ${title} (${list.length})\n\n${list.length ? shown + more : '_Không có._'}\n`;
};

export function renderReleaseMarkdown(r) {
  const stale = r.freshness.filter((f) => f.stale);
  const warn = stale.length ? `> **Dữ liệu ticket có thể đã cũ**: ${stale.map((f) => `${f.prefix} đồng bộ lần cuối ${f.lastSyncAt ? f.lastSyncAt.slice(0, 10) : 'chưa từng'}`).join('; ')}. Chạy \`mg pm refresh\` trước khi quyết định.\n` : '';
  const scope = `${r.milestone ? `, mốc ${r.milestone}` : ''}${r.since ? `, hoạt động từ ${r.since}` : ''}`;
  const open = r.risks.length + r.inFlight.length + r.notStarted.length + r.unknown.length;
  return `${[
    `## Đợt release: ${r.project}${scope}`,
    warn,
    section('Sẵn sàng release (Ready to deploy)', r.ready),
    section('Dev xong, chưa lên STG (Resolved)', r.resolved),
    section('Đã ở STG hoặc UAT, chờ QC', r.staged),
    section('Đang làm', r.inFlight),
    section('Chưa bắt đầu', r.notStarted),
    section('Rủi ro (quá hạn hoặc im lặng)', r.risks),
    section('Không rõ trạng thái', r.unknown),
    section('Đã đóng gần đây', r.closedLately),
    section('Đã huỷ', r.cancelled),
    `### Checklist cho PM (PM quyết định, công cụ chỉ gợi ý)\n\n- [ ] Chốt danh sách ticket vào release (hiện ${r.ready.length} sẵn sàng, ${r.resolved.length} Resolved chưa đóng, còn ${open} chưa xong hoặc có rủi ro)\n- [ ] Mỗi ticket rủi ro có quyết định: giữ, hoãn hoặc bỏ\n- [ ] QC đã duyệt các ticket sẵn sàng\n- [ ] Tài liệu nghiệp vụ của các ticket đã đồng bộ lên Backlog\n- [ ] Ghi chú release đã viết\n- [ ] Người trực và kế hoạch quay lui đã rõ`,
  ].filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}
