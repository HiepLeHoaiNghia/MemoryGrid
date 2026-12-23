// plan: plans/261122-backlog-ticket-index/plan.md (Phase 2 retention, approved: APPROVE: build 261122-backlog-ticket-index)
// ADR: docs/decisions/2026-11-22-multi-machine-data-ownership-and-sync.md section 7 (retention and size)
// living-docs-exempt — mg-cli host lib (shared rules for the timeline files), not a docs/features doc.
//
// Three rules on a timeline file, shared by the Backlog and the GitHub timelines (same line format:
// `- <ts> | <token> | <kind> | <actor> | <body>`):
//   1. STOP after close: once an item has been closed for more than 30 days, new lines are not added, except a change that REOPENS it
//      (so a reopen is never missed) and corrections. The count of lines not added is reported, never hidden.
//   2. FOLD after 90 days: `mg timeline compact` replaces the lines older than 90 days by a short summary block (counts, people, status
//      changes). Comments that look like a decision stay verbatim. This keeps the index and the context small; git keeps every old version,
//      so it does NOT make the repository smaller. `folded_until` records the horizon so a re-read never brings the folded lines back.
//   3. CORRECT, never edit: a comment edited or deleted at the source gets a new `correction` line; the old line stays as it was.
// Type dispatch below is by lookup tables (a repo rule), not by chains of if/else on strings.

export const STOP_AFTER_CLOSE_DAYS = 30;
export const FOLD_AFTER_DAYS = 90;
export const SUMMARY_HEADING = '## Tóm tắt (dòng cũ đã gộp)';
const DAY = 86_400_000;
const MAX_TRANSITIONS = 30;

/** Comment lines that look like a decision. A keyword match is a hint for the owner, not a decision. */
export const MARKERS = [/\bchốt\b/i, /quyết định/i, /thống nhất/i, /đồng ý/i, /thay vì/i, /\bdùng\b.{0,40}\bthay\b/i, /\brevert\b/i, /\bdecided\b/i, /\bagreed\b/i, /going with/i, /\bwe will\b/i, /chuyển sang/i];

const LINE_RE = /^- (\S+) \| (\S+) \| (\S+) \| (.*?) \| (.*)$/;
/** @returns {null | {ts:string, token:string, kind:string, actor:string, body:string, text:string}} */
export function parseLine(text) {
  const m = LINE_RE.exec(text);
  return m ? { ts: m[1], token: m[2], kind: m[3], actor: m[4], body: m[5], text } : null;
}
const tokenNumber = (t) => Number(String(t).replace(/\D+/g, '').slice(0, 15)) || 0;
/** Orders lines by time, then by the number inside the token, then by token text. */
export const byTsToken = (a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : tokenNumber(a.token) - tokenNumber(b.token) || (a.token < b.token ? -1 : a.token > b.token ? 1 : 0));

/* ------------------------------------------------------------------ is the item closed? */

const BACKLOG_STATUS_RE = /(?:^|\| )status ([^|→]*)→([^|(]+?)(?: \((?:bulk|live)[^)]*\))?(?: \||$)/;
const CLOSED_STATUSES = new Set(['Resolved', 'Closed']);
const backlogStatusTransition = (line) => {
  const m = BACKLOG_STATUS_RE.exec(line.body);
  return m ? (CLOSED_STATUSES.has(m[2].trim()) ? 'close' : 'open') : null;
};
/** What a line does to "is the item closed": 'close', 'open' or null. One table per source, keyed by the line kind. */
const TRANSITIONS = {
  backlog: { updated: backlogStatusTransition },
  github: { closed: () => 'close', merged: () => 'close', reopened: () => 'open' },
};
export const transitionOf = (source, line) => TRANSITIONS[source]?.[line.kind]?.(line) ?? null;
const APPLY = { close: (_, ts) => ts, open: () => null, none: (closed) => closed };

/** The time the item was last closed, or null when it is open (or nothing says it was closed). `lines` are parsed lines. */
export function closedAt(lines, source) {
  return [...lines].sort(byTsToken).reduce((closed, l) => APPLY[transitionOf(source, l) ?? 'none'](closed, l.ts), null);
}

/** Kinds that are always kept, whatever the state of the item: they describe the record itself. */
const ALWAYS_KEPT_KINDS = new Set(['correction', 'deleted']);

/**
 * Rule 1. `existing` and `fresh` are parsed lines. A fresh line later than STOP_AFTER_CLOSE_DAYS after the item was closed is dropped
 * unless it changes the status (a reopen) or is a correction. Returns {accepted, dropped}.
 */
export function filterAfterClose({ existing, fresh, source }) {
  let closed = closedAt(existing, source);
  const accepted = [];
  const dropped = [];
  for (const line of [...fresh].sort(byTsToken)) {
    const transition = transitionOf(source, line);
    const late = closed !== null && Date.parse(line.ts) - Date.parse(closed) > STOP_AFTER_CLOSE_DAYS * DAY;
    if (late && transition === null && !ALWAYS_KEPT_KINDS.has(line.kind)) {
      dropped.push(line);
      continue;
    }
    accepted.push(line);
    closed = APPLY[transition ?? 'none'](closed, line.ts);
  }
  return { accepted, dropped };
}

/* ------------------------------------------------------------------ the folded summary */

const TRANSITION_LABELS = {
  backlog: (line) => {
    const m = BACKLOG_STATUS_RE.exec(line.body);
    return m ? `${m[1].trim() || '?'}→${m[2].trim()}` : null;
  },
  github: (line) => (transitionOf('github', line) ? line.kind : null),
};

const emptySummary = () => ({ from: null, to: null, total: 0, kinds: {}, actors: {}, transitions: [], transitions_more: 0 });
const bump = (obj, key, n = 1) => ({ ...obj, [key]: (obj[key] ?? 0) + n });

/** Adds folded lines to a summary (counts add up; the status changes are kept in order, at most 30, the rest only counted). */
export function mergeSummary(prev, lines, source) {
  let s = { ...emptySummary(), ...prev, kinds: { ...(prev?.kinds ?? {}) }, actors: { ...(prev?.actors ?? {}) }, transitions: [...(prev?.transitions ?? [])] };
  for (const l of [...lines].sort(byTsToken)) {
    s.from = s.from === null || l.ts < s.from ? l.ts : s.from;
    s.to = s.to === null || l.ts > s.to ? l.ts : s.to;
    s.total += 1;
    s.kinds = bump(s.kinds, l.kind);
    s.actors = bump(s.actors, l.actor || '?');
    const label = TRANSITION_LABELS[source]?.(l);
    if (label) {
      if (s.transitions.length < MAX_TRANSITIONS) s.transitions.push(`${l.ts.slice(0, 10)} ${label}`);
      else s.transitions_more += 1;
    }
  }
  return s;
}

export function renderSummary(s) {
  const kinds = Object.entries(s.kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ');
  const actors = Object.entries(s.actors).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([a, n]) => `${a} ${n}`).join(', ');
  const trans = s.transitions.length ? `Chuyển trạng thái: ${s.transitions.join('; ')}${s.transitions_more ? ` (+${s.transitions_more} lần nữa)` : ''}.` : 'Không có chuyển trạng thái trong phần đã gộp.';
  return [
    SUMMARY_HEADING,
    '',
    `Từ ${s.from} đến ${s.to}: ${s.total} dòng đã gộp (${kinds}). Người tham gia: ${actors}.`,
    trans,
    'Dòng gốc nằm trong lịch sử git. Comment có dấu hiệu quyết định được giữ nguyên trong mục lịch sử bên dưới.',
  ].join('\n');
}

/* ------------------------------------------------------------------ the file: frontmatter passthrough and folding */

const TIMELINE_HEADING = '## Dòng thời gian';
const FM_RE = /^---\n([\s\S]*?)\n---\n/;

const frontLine = (text, name) => (FM_RE.exec(text)?.[1].split('\n').find((l) => l.startsWith(`${name}: `)) ?? '').slice(name.length + 2);

/** What a file carries for the retention rules: the fold horizon, the summary, the deletion mark. */
export function readRetention(text) {
  const summaryJson = frontLine(text, 'summary_json');
  return {
    foldedUntil: frontLine(text, 'folded_until').replace(/^"|"$/g, ''),
    summary: summaryJson ? JSON.parse(summaryJson) : null,
    deletedAt: frontLine(text, 'deleted_at').replace(/^"|"$/g, ''),
  };
}

/** Frontmatter lines for the retention fields (empty when there is nothing to say). */
export function retentionFrontmatter({ foldedUntil, summary, deletedAt }) {
  return [
    ...(deletedAt ? [`deleted_at: ${JSON.stringify(deletedAt)}`] : []),
    ...(foldedUntil ? [`folded_until: ${JSON.stringify(foldedUntil)}`] : []),
    ...(summary ? [`summary_json: ${JSON.stringify(summary)}`] : []),
  ];
}

/** The summary section as it sits between the description and the timeline ('' when none). */
export const summarySection = (summary) => (summary ? `${renderSummary(summary)}\n\n` : '');

/** Index where the description ends: at the summary heading when there is one, else at the timeline heading. */
export function descriptionEnd(rows) {
  const t = rows.findIndex((l) => l === TIMELINE_HEADING);
  const s = rows.findIndex((l) => l === SUMMARY_HEADING);
  return s !== -1 && (t === -1 || s < t) ? s : t === -1 ? rows.length : t;
}

const hasDecisionMarker = (body) => MARKERS.some((re) => re.test(body));

/**
 * Rule 2 on one file's text. Folds the lines older than `olderThanDays` (comments with a decision marker stay). Returns
 * {changed, content, folded, kept}; `changed` is false when nothing is old enough, so running it twice changes nothing.
 */
export function foldFile(text, { now = new Date(), olderThanDays = FOLD_AFTER_DAYS } = {}) {
  const rows = text.split('\n');
  const t = rows.findIndex((l) => l === TIMELINE_HEADING);
  if (t === -1) return { changed: false, content: text, folded: 0, kept: 0 };
  const source = (frontLine(text, 'source') || 'backlog').replace(/^"|"$/g, '');
  const cutoff = new Date(now.getTime() - olderThanDays * DAY).toISOString();
  const timeline = rows.slice(t + 1).filter((l) => l.startsWith('- '));
  const parsed = timeline.map((l) => ({ raw: l, line: parseLine(l) }));
  const old = parsed.filter((p) => p.line && p.line.ts < cutoff);
  const keep = old.filter((p) => p.line.kind === 'comment' && hasDecisionMarker(p.line.body));
  const fold = old.filter((p) => !keep.includes(p));
  if (fold.length === 0) return { changed: false, content: text, folded: 0, kept: keep.length };

  const prev = readRetention(text);
  const summary = mergeSummary(prev.summary, fold.map((p) => p.line), source);
  const foldedUntil = fold.reduce((m, p) => (p.line.ts > m ? p.line.ts : m), prev.foldedUntil || '');
  const remaining = parsed.filter((p) => !fold.includes(p)).map((p) => p.raw);

  const end = descriptionEnd(rows);
  const fmMatch = FM_RE.exec(text);
  const front = fmMatch[1].split('\n').filter((l) => !/^(folded_until|summary_json): /.test(l));
  const head = rows.slice(fmMatch[0].split('\n').length - 1, end);
  const content = `---\n${[...front, ...retentionFrontmatter({ foldedUntil, summary })].join('\n')}\n---\n${head.join('\n').replace(/\s+$/, '')}\n\n${summarySection(summary)}${TIMELINE_HEADING}\n\n${remaining.join('\n')}\n`;
  return { changed: true, content, folded: fold.length, kept: keep.length };
}

/* ------------------------------------------------------------------ corrections */

const compact = (iso) => String(iso).replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
/** A token for a correction line: one per edit time of a comment, so a second edit adds a second line and a re-read adds none. */
export const editToken = (commentId, updatedAt) => `x${commentId}_${compact(updatedAt)}`;
export const deleteToken = (originalToken) => `d${originalToken}`;

/**
 * What a correction line says about an edited comment, within the 160 characters a line body holds. The stored line only holds the first 160
 * characters of the old text (a trailing "…" marks that it was cut), so the correction shows WHERE the text changed:
 *   - it diverges inside the stored part: the new text from a few characters before the first difference;
 *   - the stored part is unchanged and the old text was complete: what was added after it;
 *   - the stored part is unchanged and the old text was cut: the end of the new text (the change is somewhere beyond the stored part).
 */
export function editedBody(oldBody, newFull) {
  const cut = /…$/.test(oldBody);
  const old = Array.from(oldBody.replace(/…$/, ''));
  const now = Array.from(String(newFull ?? '').replace(/\s+/g, ' ').trim());
  let common = 0;
  while (common < old.length && common < now.length && old[common] === now[common]) common++;
  const text = (from, to) => now.slice(from, to).join('');
  if (common < old.length) return `edited from char ${common}: ${common > 15 ? '…' : ''}${text(Math.max(0, common - 15), common + 95)}`;
  if (cut) return `edited (first ${old.length} chars unchanged), now ends: …${text(-90)}`;
  return now.length > old.length ? `edited, added: ${text(old.length, old.length + 115).trim()}` : 'edited (the text is unchanged in the part that was recorded)';
}
