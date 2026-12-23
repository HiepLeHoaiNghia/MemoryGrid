// plan: plans/261122-backlog-ticket-index/plan.md (Phase 4-5, approved: APPROVE: build 261122-backlog-ticket-index)
// ADR: docs/decisions/2026-11-22-multi-machine-data-ownership-and-sync.md (kinds 3-4, section 8)
// living-docs-exempt — mg-cli host lib (reads the MemoryGrid vault), not a docs/features doc.
//
// The READ side of the ticket timeline: `mg timeline show <key>` builds a short view of one ticket with a size cap, from
//   - the live state of the ticket (read now, with the time of the read: the timeline never says who holds a ticket NOW),
//   - the decision facts in the vault's temporal knowledge graph (kg/), the ones valid today first and the ones they replaced after,
//   - agent notes (derived/notes/..., one file per note, marked unreviewed until the owner reviews),
//   - the timeline lines, newest first, as many as the cap allows, with the number left out and how to get them.
// `mg timeline note` writes an agent note; `mg timeline candidates` lists comment lines that look like a decision, for the owner to
// turn into a fact (nothing is written for them).
import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createMcpClient, readState, redactBlock, DEFAULT_MCP_URL } from './timeline.mjs';
import { atomicWrite, clip } from './line-format.mjs'; // plan-exempt — plans/261124-source-adapters/plan.md (Phase 5)
import { createGh } from './timeline-github.mjs';
import { MARKERS } from './timeline-retention.mjs';
import { SOURCES } from './sources.mjs'; // plan-exempt — plans/261124-source-adapters/plan.md: historyDirs is no longer used here

export const DEFAULT_CAP = 6000;
export const MAX_NOTE_LINES = 15;

/* ------------------------------------------------------------------ keys and paths */

export function parseRef(input) {
  const s = String(input ?? '').trim();
  for (const row of Object.values(SOURCES)) {
    const ref = row.parseRef(s);
    if (ref) return ref;
  }
  throw new Error(`"${input}" is not a ticket key: expected ${Object.values(SOURCES).map((row) => row.refExample).join(' or ')}`);
}

export const itemFile = (root, ref) => SOURCES[ref.source].fileOf(root, ref);
export const notesDir = (root, ref) => path.join(root, 'derived', 'notes', ...ref.id.split('/'));

/** Backlog keys of the known projects found in the current git branch name of `cwd`. This is the only binding the tool can see by itself. */
export function boundKeys(root, cwd) {
  const projects = Object.keys(readState(root).projects ?? {});
  if (!projects.length) return { branch: null, keys: [] };
  let branch = '';
  try {
    branch = execFileSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return { branch: null, keys: [] };
  }
  const keys = [...new Set(branch.match(new RegExp(`\\b(?:${projects.join('|')})-\\d+\\b`, 'g')) ?? [])];
  return { branch, keys };
}

/* ------------------------------------------------------------------ reading the stored pieces */

function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const out = {};
  for (const l of (m ? m[1] : '').split('\n')) {
    const i = l.indexOf(': ');
    if (i > 0) out[l.slice(0, i)] = l.slice(i + 2).replace(/^"|"$/g, '');
  }
  return out;
}

export function loadItem(root, ref) {
  const file = itemFile(root, ref);
  if (!existsSync(file)) return null;
  const text = readFileSync(file, 'utf8');
  const rows = text.split('\n');
  const t = rows.findIndex((l) => l === '## Dòng thời gian');
  const d = rows.findIndex((l) => l === '## Mô tả');
  const h1 = rows.find((l) => l.startsWith('# '));
  return {
    file,
    meta: frontmatter(text),
    title: h1 ? h1.replace(/^# \S+ ?/, '') : '',
    description: d === -1 ? '' : rows.slice(d + 1, t === -1 ? rows.length : t).join('\n').trim(),
    timeline: t === -1 ? [] : rows.slice(t + 1).filter((l) => l.startsWith('- ')),
  };
}

export function loadNotes(root, ref) {
  const dir = notesDir(root, ref);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .reverse()
    .map((f) => {
      const text = readFileSync(path.join(dir, f), 'utf8');
      const meta = frontmatter(text);
      return { file: f, meta, body: text.replace(/^---\n[\s\S]*?\n---\n/, '').trim() };
    });
}

/** Decision facts of the ticket from kg/ (the files `memory_kg_add` writes): subject is the key or `<key>/<topic>`. */
export function loadFacts(root, ref, today = new Date().toISOString().slice(0, 10)) {
  const dir = path.join(root, 'kg');
  if (!existsSync(dir)) return { active: [], ended: [] };
  const facts = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.md'))) {
    const rows = readFileSync(path.join(dir, f), 'utf8').split('\n');
    const subject = (rows[0] ?? '').replace(/^# /, '').trim();
    if (subject !== ref.key && !subject.startsWith(`${ref.key}/`)) continue;
    for (const r of rows.filter((l) => l.startsWith('|') && !/^\|[-| ]+\|$/.test(l) && !l.startsWith('| predicate'))) {
      const cells = r.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
      facts.push({ subject, predicate: cells[0], object: cells[1], from: cells[2] ?? '', to: cells[3] ?? '' });
    }
  }
  facts.sort((a, b) => (a.from < b.from ? -1 : 1));
  const isActive = (x) => !x.to || x.to >= today;
  return { active: facts.filter(isActive), ended: facts.filter((x) => !isActive(x)) };
}

/** How the live state of one item is read, by source. A source with no row here (a folder of exports) has no live state. */
const LIVE_READERS = {
  async backlog(ref, { mcpUrl, now }) {
    const client = await createMcpClient(mcpUrl);
    const i = await client.callTool('get_issue', { issueKey: ref.key });
    return { ok: true, at: now.toISOString(), lines: [`status: ${i.status?.name ?? '?'}`, `assignee: ${i.assignee?.name ?? '(none)'}`, `updated: ${i.updated ?? '?'}`] };
  },
  async github(ref, { gh, now }) {
    const i = await gh(`repos/${ref.repo}/issues/${ref.number}`);
    const merged = i.pull_request?.merged_at ? ` (merged ${i.pull_request.merged_at})` : '';
    return {
      ok: true,
      at: now.toISOString(),
      lines: [`state: ${i.state}${merged}`, `assignees: ${(i.assignees ?? []).map((a) => a.login).join(', ') || '(none)'}`, `labels: ${(i.labels ?? []).map((l) => l.name ?? l).join(', ') || '(none)'}`, `updated: ${i.updated_at ?? '?'}`],
    };
  },
};

/** The current state, read now. A failure is returned as `ok:false` with its reason and shown; it is never silently left out. */
export async function readLive(ref, { mcpUrl = process.env.MG_BACKLOG_MCP_URL || DEFAULT_MCP_URL, gh = createGh(), now = new Date() } = {}) {
  const reader = LIVE_READERS[ref.source];
  if (!reader) return { ok: false, at: now.toISOString(), reason: `the source "${ref.source}" keeps no live state (it is a folder of exported comments): only the history below exists` };
  try {
    return await reader(ref, { mcpUrl, gh, now });
  } catch (err) {
    return { ok: false, at: now.toISOString(), reason: String(err.message).slice(0, 200) };
  }
}

/* ------------------------------------------------------------------ the view */

const lineTs = (l) => (l.match(/^- (\S+) \|/) ?? [])[1] ?? '';

/**
 * @param {object} p
 * @param {object} p.ref, p.item (null when the ticket has no file), p.notes, p.facts, p.live, p.syncedAt (ISO or null), p.binding (string)
 * @param {object} [p.opts] {cap, all, section, since, query}
 */
export function renderView({ ref, item, notes, facts, live, syncedAt, binding, opts = {}, now = new Date() }) {
  const cap = opts.all || opts.section ? Infinity : opts.cap ?? DEFAULT_CAP;
  const words = String(opts.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const match = (s) => words.every((w) => s.toLowerCase().includes(w));
  const head = [`# ${ref.key} ${item?.title ?? '(no timeline file yet: run the sync)'}`, ...(item?.meta?.deleted_at ? [`ĐÃ BỊ XÓA ở nguồn (ghi nhận lúc ${item.meta.deleted_at.replace(/^"|"$/g, '')}): lịch sử dưới đây là tất cả những gì còn lại.`] : []), `Binding: ${binding}. Chỉ để đọc: muốn nhận việc, key phải do chủ nêu hoặc gắn vào nhánh/worktree/plan; trạng thái dưới đây đọc live, phần còn lại là lịch sử.`, ''];

  const state = ['## Trạng thái hiện tại (đọc live)', ...(live.ok ? [`Đọc lúc ${live.at}`, ...live.lines.map((l) => `- ${l}`)] : live.skipped ? ['Không đọc trạng thái hiện tại (--no-live): chỉ có lịch sử; đừng suy ra trạng thái từ lịch sử.'] : [`UNAVAILABLE lúc ${live.at}: ${live.reason}. Không có trạng thái hiện tại trong bản này; đừng suy ra từ lịch sử.`]), ''];

  const dec = [];
  if (facts.active.length || facts.ended.length) {
    dec.push('## Quyết định (đồ thị tri thức theo thời gian)');
    for (const f of facts.active) dec.push(`- HIỆU LỰC từ ${f.from}${f.to ? ` đến ${f.to}` : ''}: ${f.subject} ${f.predicate} = ${f.object}`);
    for (const f of facts.ended) dec.push(`- đã thay thế (${f.from} → ${f.to}): ${f.subject} ${f.predicate} = ${f.object}`);
    dec.push('');
  }

  const noteLines = [];
  const shownNotes = notes.filter((n) => !words.length || match(n.body)).slice(0, 5);
  if (shownNotes.length) {
    noteLines.push('## Ghi chú của agent');
    for (const n of shownNotes) noteLines.push(`### ${n.meta.created_at ?? n.file} (${n.meta.machine ?? '?'}, ${n.meta.status === 'reviewed' ? 'đã duyệt' : 'chưa duyệt'})`, n.body, '');
    if (notes.length > shownNotes.length && !words.length) noteLines.push(`(còn ${notes.length - shownNotes.length} ghi chú cũ hơn; mở thư mục ${path.relative(process.cwd(), notesDir(process.env.MG_INSTALL_ROOT_OVERRIDE || '', ref)) || 'derived/notes'})`, '');
  }

  let tl = (item?.timeline ?? []).filter((l) => (!opts.since || lineTs(l) >= opts.since) && (!words.length || match(l))).reverse();
  const tlTotal = tl.length;
  const fixedLen = [...head, ...state, ...dec, ...noteLines].join('\n').length;
  const remaining = Math.max(0, cap - fixedLen);
  if (cap !== Infinity) {
    const budget = Math.max(600, Math.floor(remaining * 0.65));
    const kept = [];
    let used = 0;
    for (const l of tl) {
      if (used + l.length + 1 > budget && kept.length > 0) break;
      kept.push(l);
      used += l.length + 1;
    }
    tl = kept;
  }
  const tlBlock = ['## Lịch sử (mới nhất trước; mỗi dòng là điều đã xảy ra vào lúc đó, không phải trạng thái hiện tại)', ...tl];
  if (tl.length < tlTotal) tlBlock.push(opts.plain ? `... còn ${tlTotal - tl.length} dòng cũ hơn: thu hẹp bằng since, query hoặc section, hoặc tăng cap` : `... còn ${tlTotal - tl.length} dòng cũ hơn: dùng --since=<ngày>, --query="<từ>", --section=timeline hoặc --all`);
  tlBlock.push('');

  const syncedOld = Boolean(syncedAt) && (now - new Date(syncedAt)) / 60000 > 30;
  // `plain` is for a reader that is not at a keyboard (the agent tool): the age of the history is said, no command is named.
  const foot = opts.plain
    ? [`Lịch sử đồng bộ lần cuối ${syncedAt ?? 'chưa rõ'}${syncedOld ? ' (quá 30 phút: có thể thiếu sự kiện mới; trạng thái hiện tại ở trên đọc trực tiếp từ nguồn)' : ''}.`]
    : [`Nguồn lịch sử: ${item?.file ? path.basename(item.file) : 'chưa có'}; đồng bộ lần cuối ${syncedAt ?? 'chưa rõ'}${syncedOld ? ' (quá 30 phút: chạy mg timeline sync / sync-github trước khi tin lịch sử)' : ''}.`, `Tìm theo nghĩa: memory_search với path_prefix "derived/" (ví dụ "${item ? path.relative(process.cwd(), item.file).replace(/^.*?derived\//, 'derived/') : 'derived/'}").`];
  const usedSoFar = [...head, ...state, ...dec, ...noteLines, ...tlBlock, ...foot].join('\n').length;
  let desc = item?.description ?? '';
  // The description gets what is left; the lines that wrap it ("## Mô tả", the cut notice) are about 130 characters.
  const room = cap === Infinity ? Infinity : Math.max(400, cap - usedSoFar - 130);
  const descCut = desc.length > room;
  if (descCut) desc = `${desc.slice(0, room)}…`;
  const descBlock = ['## Mô tả', desc || '(trống)', ...(descCut ? ['(mô tả bị cắt cho vừa trần; dùng --section=description để xem đủ)'] : []), ''];

  const sections = { state, decisions: dec, notes: noteLines, timeline: tlBlock, description: descBlock };
  if (opts.section) {
    if (!sections[opts.section]) throw new Error(`--section must be one of: ${Object.keys(sections).join(', ')}`);
    return [...head.slice(0, 2), '', ...sections[opts.section]].join('\n');
  }
  return [...head, ...state, ...dec, ...noteLines, ...tlBlock, ...descBlock, ...foot].join('\n');
}

/* ------------------------------------------------------------------ agent notes */

const NOTE_STATUSES = ['in-progress', 'blocked', 'completed'];

/** One file per note, so notes written on several machines never merge-conflict. Secrets are scanned out before writing. */
export function writeNote(root, ref, { summary, status = 'in-progress', decisions = [], open = [], machine = hostname(), now = new Date() }) {
  if (!NOTE_STATUSES.includes(status)) throw new Error(`--status must be one of: ${NOTE_STATUSES.join(', ')}`);
  const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  if (!one(summary)) throw new Error('--summary is required: what was tried, why it was chosen, what comes next');
  const lines = [one(summary), ...decisions.map((d) => `quyết định (đề xuất): ${one(d)}`), ...open.map((o) => `còn mở: ${one(o)}`)];
  if (lines.length > MAX_NOTE_LINES) throw new Error(`a note holds at most ${MAX_NOTE_LINES} lines, got ${lines.length}: keep only what no source system has`);
  if (lines.some((l) => l.length > 300)) throw new Error('a note line holds at most 300 characters');
  const body = redactBlock(lines.map((l) => `- ${l}`).join('\n'));
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const file = path.join(notesDir(root, ref), `${stamp}-${randomBytes(2).toString('hex')}.md`);
  atomicWrite(file, `---\nkey: ${ref.key}\nsource: agent\nstatus: unreviewed\nrun_status: ${status}\nmachine: ${JSON.stringify(machine)}\ncreated_at: ${JSON.stringify(now.toISOString())}\n---\n\n${body}\n`);
  return { file, lines: lines.length };
}

/* ------------------------------------------------------------------ decision candidates */

// The decision markers are shared with the folding rule (timeline-retention.mjs): a comment that looks like a decision is never folded away.

/** Comment lines that look like a decision. A keyword match is a hint for the owner to look at, not a decision: nothing is written. */
export function findDecisionCandidates(root, { ref = null, since = '', limit = 30, enabled = null } = {}) {
  const files = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.md') && !e.name.startsWith('_')) files.push(p); // plan-exempt — plans/261124-source-adapters/plan.md: a folder document has any name, not only a ticket key
    }
  };
  // plan-exempt — plans/261124-source-adapters/plan.md: layered review round 2 (AC 8): a history of a source whose connection is off is not read.
  if (ref) {
    if (enabled && !enabled.has(ref.source)) return [];
    files.push(itemFile(root, ref));
  } else for (const [name, row] of Object.entries(SOURCES)) if (!enabled || enabled.has(name)) walk(path.join(root, 'derived', row.dir));
  const out = [];
  for (const f of files.filter(existsSync)) {
    const text = readFileSync(f, 'utf8');
    const key = (text.match(/^key: (.*)$/m) ?? [])[1];
    for (const l of text.split('\n').filter((x) => /^- \S+ \| [\w.-]+ \| comment \|/.test(x))) { // plan-exempt — plans/261124-source-adapters/plan.md: a reply token of the folder source carries a dot (c1.r1)
      const [ts, token, , actor, ...rest] = l.slice(2).split(' | ');
      if (since && ts < since) continue;
      const body = rest.join(' | ');
      const hits = MARKERS.filter((re) => re.test(body)).length;
      if (hits) out.push({ key, ts, token, actor, hits, text: clip(body, 160) });
    }
  }
  return out.sort((a, b) => b.hits - a.hits || (a.ts < b.ts ? 1 : -1)).slice(0, limit);
}
