// plan: plans/261219-pm-preset/plan.md (Phase 1, T2-T6)
// living-docs-exempt — internal library of the pm feature group; documented in docs/features/pm/pm-portfolio-digest/feature.md.
//
// The portfolio digest: one deterministic reading of the tickets (derived/backlog), the progress log, the plans and the project registry, with
// RULES that raise flags and a documented score that ranks them. Nothing here is a model's opinion: every flag carries its evidence, so the PM
// can check it, and the `pm-advisor` skill builds options and a recommendation on top. The Markdown carries no clock time and no "N days ago",
// only dates, so the same data gives the same bytes and a refresh does not dirty the tree by itself.
import { readdirSync, readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadRegistry } from '../mg-cli/lib/project-registry.mjs';
import { readState } from '../mg-cli/lib/timeline.mjs';
import { listProjects, lookRoots } from '../memory-core/progress.mjs';
import { readTickets, backlogPrefixes, DUE_CLASSES } from './tickets.mjs';
import { loadSettings, DEFAULT_LIMITS } from './settings.mjs';
import { loadWorkflows, resolveWorkflow, compileWorkflow, DEFAULT_FORGET_DAYS, DEFAULT_DORMANT_DAYS, DEFAULT_MIN_LIVE } from './workflow.mjs';

const DAY = 86_400_000;
export const DEFAULTS = DEFAULT_LIMITS;
/** The score of each rule; a ticket's score is the sum of its flags. `overdue` adds 1 more when it is a week or more late. */
export const SCORES = { overdue: 5, 'stale-active': 3, 'active-unassigned': 2, 'prod-ready-not-shipped': 2, 'resolved-not-handed-off': 1, 'staged-not-promoted': 1, 'release-ready': 0 };
// The generic option lines that used to sit here (the same three sentences on every ticket) are gone: the advisor weighs real options from the evidence of each ticket.

const dayOf = (ts) => (ts ? String(ts).slice(0, 10) : null);
const KEY_RE = /\b[A-Z][A-Z0-9]+-\d+\b/g;

function readPlans(root) {
  const dir = path.join(root, 'plans');
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const file = path.join(dir, name, 'plan.md');
    if (!existsSync(file)) continue;
    let head = '';
    try {
      head = /^---\n([\s\S]*?)\n---/.exec(readFileSync(file, 'utf8'))?.[1] ?? '';
    } catch { continue; }
    const f = (k) => new RegExp(`^${k}:\\s*(.*)$`, 'm').exec(head)?.[1]?.trim() ?? '';
    out.push({ name, status: f('status'), project: f('project').toLowerCase(), keys: [...new Set(`${f('ticket')} ${name}`.match(KEY_RE) ?? [])] });
  }
  return out;
}

/** The class of the stage a ticket is in decides which rules apply; the limits are the stage's own (`maxDays`, `forgetAfterDays`), declared in the workflow. */
const STUCK_RULE = { resolved: 'resolved-not-handed-off', staged: 'staged-not-promoted', 'release-ready': 'prod-ready-not-shipped' };
const idleOf = (t, ctx) => (t.lastActivity ? ctx.now - Date.parse(t.lastActivity) : Infinity);
const forgottenOf = (t, stage, ctx) => STUCK_RULE[t.statusClass] !== undefined && idleOf(t, ctx) > (stage?.forgetAfterDays ?? DEFAULT_FORGET_DAYS) * DAY;
/** Nobody started it, nobody touched it for long, and nobody promised a date: with a due date it stays counted, late or not. */
const dormantOf = (t, stage, ctx) => t.statusClass === 'todo' && !t.due && idleOf(t, ctx) > (stage?.forgetAfterDays ?? DEFAULT_DORMANT_DAYS) * DAY;

/** Waiting for production with a release date that has not come: the date decides, not the limit of the stage. */
const isPlanned = (t, today) => t.statusClass === 'release-ready' && t.release !== null && t.release >= today;

function flagsOf(t, ctx, stage) {
  const flags = [];
  const add = (rule, evidence) => flags.push({ rule, evidence });
  const idle = idleOf(t, ctx);
  const max = stage?.maxDays ?? null;
  if (DUE_CLASSES.has(t.statusClass) && t.due && t.due < ctx.today) {
    const late = Math.floor((Date.parse(ctx.today) - Date.parse(t.due)) / DAY);
    add('overdue', `due ${t.due}, status ${t.status}, last activity ${dayOf(t.lastActivity)}${late >= 7 ? ' (a week or more late)' : ''}`);
  }
  if ((t.statusClass === 'active' || t.statusClass === 'waiting') && max && idle > max * DAY) add('stale-active', `${t.status} and no line since ${dayOf(t.lastActivity)} (limit ${max} days)`);
  if (t.statusClass === 'active' && t.unassignedFrom) add('active-unassigned', `${t.status}; ${t.unassignedFrom} was taken off and nobody took over`);
  // Bounded above: a ticket that has sat there for months is long since shipped and forgotten, not waiting for a hand-off.
  // Waiting for production is no delay while the planned release date has not come (the day itself included).
  const rule = STUCK_RULE[t.statusClass];
  const release = t.statusClass === 'release-ready' ? t.release : null;
  const planned = isPlanned(t, ctx.today);
  const when = release === null ? '' : planned ? `, planned for release on ${release}` : `, its release date ${release} has passed`;
  if (rule && max && idle > max * DAY && !planned && !forgottenOf(t, stage, ctx)) add(rule, `${t.status} since ${dayOf(t.lastActivity)} (limit ${max} days in "${stage?.name ?? t.status}")${when}`);
  if (t.statusClass === 'release-ready') add('release-ready', `${t.status} since ${dayOf(t.lastActivity)}${when}`);
  return flags.sort((a, b) => (a.rule < b.rule ? -1 : 1));
}

const scoreOf = (flags) => flags.reduce((n, f) => n + SCORES[f.rule] + (f.rule === 'overdue' && /a week or more/.test(f.evidence) ? 1 : 0), 0);

/**
 * @returns {{generatedAt:string, newestEvent:string|null, backlogFreshness:object[], projects:object[], unregistered:object[], attention:object[], unreadable:number, notes:string[]}}
 */
export function buildDigest({ root, now = new Date(), project = null, workflowStore = null, ...limits }) {
  const settings = loadSettings(root);
  const cfg = { ...settings.limits, ...limits };
  const store = workflowStore ?? loadWorkflows(root);
  const notes = [...settings.problems, ...store.problems];
  const wfOf = (name) => { const wf = resolveWorkflow(store, name); return { wf, lookup: compileWorkflow(wf) }; };
  const reg = loadRegistry(root);
  if (!reg.ok) notes.push(reg.error);
  const registered = reg.ok ? reg.projects : [];

  let state = { projects: {} };
  try { state = readState(root) ?? state; } catch { /* no state file: every prefix reads as never synced */ }
  let progress = new Map();
  try {
    progress = new Map(listProjects(lookRoots({}, { root }), { now, staleDays: cfg.progressQuietDays }).map((r) => [r.project, r]));
  } catch (err) {
    notes.push(`progress log not read: ${err.message}`);
  }
  const plans = readPlans(root);
  const ctx = { now: now.getTime(), today: now.toISOString().slice(0, 10), ...cfg };

  const prefixes = backlogPrefixes(root);
  const owned = new Set();
  const projects = [];
  let unreadable = 0;
  let newest = null;
  const seen = (ts) => { if (ts && (!newest || ts > newest)) newest = ts; };

  for (const reg1 of registered) {
    const mine = (reg1.sources.backlog ?? []).map((p) => String(p).toUpperCase());
    const row = progress.get(reg1.project);
    if (project && reg1.project !== project) { mine.forEach((p) => owned.add(p)); continue; }
    if (!mine.some((p) => prefixes.includes(p)) && !row) continue;
    const tickets = [];
    for (const prefix of mine) {
      owned.add(prefix);
      const r = readTickets(root, prefix, { lookup: wfOf(reg1.project).lookup });
      unreadable += r.unreadable.length;
      tickets.push(...r.tickets);
    }
    projects.push(describeProject(reg1.project, reg1.folder, mine, tickets, row, state, plans, ctx, seen, wfOf(reg1.project).wf));
  }
  for (const [name, row] of progress) {
    if (project && name !== project) continue;
    if (registered.some((r) => r.project === name)) continue;
    projects.push(describeProject(name, null, [], [], row, state, plans, ctx, seen, wfOf(name).wf));
  }
  projects.sort((a, b) => (a.project < b.project ? -1 : 1));

  const unregistered = prefixes.filter((p) => !owned.has(p)).map((prefix) => ({ prefix, tickets: readTickets(root, prefix, { lookup: wfOf(null).lookup }).tickets.length })).filter((u) => u.tickets > 0);
  const empty = registered.filter((r) => !projects.some((p) => p.project === r.project) && (!project || r.project === project)).map((r) => r.project);
  if (empty.length && !project) notes.push(`registered projects with no ticket data and no progress line: ${empty.join(', ')}`);
  if (!prefixes.length) notes.push('no ticket data under derived/backlog (run mg timeline sync)');
  if (project && !projects.length) notes.push(`no data for project "${project}"`);

  const freshness = [...new Set(projects.flatMap((p) => p.prefixes))].sort().map((prefix) => freshnessOf(prefix, state, ctx));
  const attention = projects.flatMap((p) => p.tickets.filter((t) => t.score > 0).map((t) => ({ key: t.key, project: p.project, title: t.title, score: t.score, flags: t.flags })));
  attention.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const unknown = new Map();
  for (const p of projects) {
    for (const t of p.tickets) {
      if (t.statusClass !== 'unknown' || t.status === 'không rõ') continue;
      const u = unknown.get(t.status) ?? { status: t.status, tickets: 0, examples: [] };
      u.tickets += 1;
      if (u.examples.length < 3) u.examples.push(t.key);
      unknown.set(t.status, u);
    }
  }
  const unknownStatuses = [...unknown.values()].sort((a, b) => b.tickets - a.tickets || (a.status < b.status ? -1 : 1));
  return { generatedAt: now.toISOString(), newestEvent: dayOf(newest), backlogFreshness: freshness, projects, unregistered, unknownStatuses, attention, unreadable, notes, limits: cfg, workflow: { version: store.version, file: store.file } };
}

/**
 * What a workflow that is NOT saved yet would do to the health of each project: the digest as it is now against the digest read with the proposed workflow (the default, or an override for `project`).
 * Writes nothing and reads only the files the digest reads.
 */
export function healthImpact({ root, now = new Date(), project = null, workflow }) {
  const store = loadWorkflows(root);
  const state = { default: store.state.default, projects: { ...store.state.projects } };
  if (project) state.projects[project] = workflow;
  else state.default = workflow;
  const row = (p) => ({ health: p.health, live: p.healthDetail.live, late: p.healthDetail.late, latePct: p.healthDetail.latePct });
  const before = buildDigest({ root, now }).projects;
  const after = buildDigest({ root, now, workflowStore: { ...store, state } }).projects;
  return before.filter((p) => p.counts.total > 0).map((p) => ({ project: p.project, before: row(p), after: row(after.find((a) => a.project === p.project)) }));
}

function freshnessOf(prefix, state, ctx) {
  const at = state?.projects?.[prefix]?.last_sync_at ?? null;
  const ageHours = at ? Math.max(0, Math.floor((ctx.now - Date.parse(at)) / 3_600_000)) : null;
  return { prefix, lastSyncAt: at, ageHours, stale: ageHours === null || ageHours > ctx.dataStaleHours, dead: ageHours === null || ageHours > ctx.dataDeadDays * 24 };
}

const LIVE = new Set(['todo', 'active', 'waiting', 'resolved', 'staged', 'release-ready']);

function describeProject(name, folder, prefixes, rawTickets, row, state, plans, base, seen, wf) {
  const stageById = new Map(wf.stages.map((s) => [s.id, s]));
  const fresh = prefixes.map((p) => freshnessOf(p, state, base)).filter((f) => f.stale).sort((a, b) => ((a.lastSyncAt ?? '') < (b.lastSyncAt ?? '') ? -1 : 1));
  // Time rules (overdue, silent) are read AS OF the data: with ticket data 24 days old, "no line for 7 days" would be an artefact of the delay.
  const newestLine = rawTickets.map((t) => t.lastActivity).filter(Boolean).sort().pop();
  const stamp = fresh.length ? (fresh[0].lastSyncAt ?? newestLine ?? null) : null;
  const asOf = stamp && Date.parse(stamp) < base.now ? Date.parse(stamp) : base.now;
  const ctx = { ...base, now: asOf, today: new Date(asOf).toISOString().slice(0, 10) };
  const tickets = rawTickets.map((t) => {
    seen(t.lastActivity);
    const stage = stageById.get(t.stage) ?? null;
    const flags = flagsOf(t, ctx, stage);
    return { key: t.key, title: t.title, status: t.status, stage: t.stage, statusClass: t.statusClass, statusInferred: t.statusInferred, assignee: t.assignee, due: t.due, milestone: t.milestone, release: t.release, lastActivity: t.lastActivity, flags, score: scoreOf(flags), forgotten: forgottenOf(t, stage, ctx), dormant: dormantOf(t, stage, ctx), wave: null };
  }).sort((a, b) => (a.key.length - b.key.length) || (a.key < b.key ? -1 : 1));
  const counts = { todo: 0, active: 0, waiting: 0, paused: 0, resolved: 0, staged: 0, 'release-ready': 0, closed: 0, cancelled: 0, unknown: 0, total: tickets.length };
  for (const t of tickets) counts[t.statusClass] += 1;
  const byStage = wf.stages.map((s) => ({ stage: s.id, name: s.name, kind: s.kind, env: s.env ?? null, maxDays: s.maxDays ?? null, count: tickets.filter((t) => t.stage === s.id).length }));
  const flags = [];
  if (fresh.length) {
    const f = fresh[0];
    flags.push({ rule: 'data-stale', evidence: f.lastSyncAt ? `Backlog ${f.prefix} last synced ${dayOf(f.lastSyncAt)}, older than ${ctx.dataStaleHours} h` : `Backlog ${f.prefix} never synced` });
  }
  const last = row?.last ? { date: row.last.date, time: row.last.time, status: row.last.status, text: row.last.text } : null;
  if (last) seen(`${last.date}T${last.time ?? '00:00'}`);
  if (!row || row.entries === 0) flags.push({ rule: 'no-progress-log', evidence: 'no line in the progress log for this project' });
  else if (row.stale) flags.push({ rule: 'quiet-project', evidence: `last progress line ${last?.date}, older than ${ctx.progressQuietDays} days` });
  if (row?.activity?.unlogged) flags.push({ rule: 'unlogged-activity', evidence: `${row.activity.changed ?? 'some'} file(s) changed since the last progress line` });
  const open = plans.filter((p) => p.status !== 'done' && p.status !== 'completed' && (p.project === name || p.keys.some((k) => prefixes.includes(k.split('-')[0])))).length;
  const dead = fresh.some((f) => f.dead);
  // Health is the share of live tickets that are late, read against the lines of the workflow. Closed, cancelled, paused and long-forgotten tickets are not live work.
  // The ones left out are not silent, though: `longWaiting` counts per stage what nobody handed over after the developer, `dormant` what nobody ever started.
  const leftOut = (is, fallback) => ({
    total: tickets.filter(is).length,
    byStage: wf.stages.map((s) => ({ stage: s.id, name: s.name, days: s.forgetAfterDays ?? fallback, count: tickets.filter((t) => is(t) && t.stage === s.id).length })).filter((s) => s.count > 0),
  });
  const longWaiting = leftOut((t) => t.forgotten, DEFAULT_FORGET_DAYS);
  const dormant = leftOut((t) => t.dormant, DEFAULT_DORMANT_DAYS);
  const live = tickets.filter((t) => LIVE.has(t.statusClass) && !t.forgotten && !t.dormant);
  const late = live.filter((t) => t.score > 0);
  const latePct = live.length ? Math.round((1000 * late.length) / live.length) / 10 : 0;
  const { redPct, amberPct } = wf.health;
  const minLive = wf.health.minLive ?? DEFAULT_MIN_LIVE;
  const tooSmall = live.length < minLive;
  const health = dead || (latePct >= redPct && !tooSmall) ? 'red' : latePct >= amberPct || fresh.length ? 'amber' : 'green';
  const reason = dead ? 'ticket data is older than the limit' : latePct >= redPct && tooSmall ? `${latePct}% of only ${live.length} live tickets are late: too few to call it red (red needs at least ${minLive} live tickets; amber from ${amberPct}%)` : latePct >= redPct ? `${latePct}% of live tickets are late (red from ${redPct}%)` : latePct >= amberPct ? `${latePct}% of live tickets are late (amber from ${amberPct}%)` : fresh.length ? 'ticket data is old' : `${latePct}% late, under ${amberPct}%`;
  const tally = (keys) => keys.reduce((m, k) => ({ ...m, [k]: (m[k] ?? 0) + 1 }), {});
  const lateByStage = tally(late.map((t) => t.stage ?? 'unknown'));
  const lateByRule = tally(late.flatMap((t) => t.flags.filter((f) => f.rule !== 'release-ready').map((f) => f.rule)));
  const waves = markWaves(live, wf, ctx.today);
  return { project: name, folder, prefixes, counts, byStage, flags, health, healthDetail: { live: live.length, late: late.length, latePct, redPct, amberPct, minLive, reason, lateByStage, lateByRule }, longWaiting, dormant, waves, asOf: new Date(asOf).toISOString(), progress: { last, entries: row?.entries ?? 0 }, openPlans: open, tickets };
}

/** Fewer tickets than this on one day is ordinary work, not a wave. */
const WAVE_MIN = 10;

/**
 * Groups of live tickets that reach the limit of their stage together because they were last touched on the same day (usually a bulk update), when the group alone is
 * enough to colour the project. They explain a jump of the health, before or after it happens; the health itself is computed without them.
 * `latePctThen` is the share of live tickets that will be late by that day if nobody updates anything. Writes the id of the wave on each of its tickets, so they can be listed.
 */
function markWaves(live, wf, today) {
  const maxOf = new Map(wf.stages.map((s) => [s.id, s.maxDays ?? null]));
  /** The day a ticket reaches the limit of its stage when nobody touches it; null when no limit applies. */
  const limitDay = (t) => (maxOf.get(t.stage) && t.lastActivity && !isPlanned(t, today) ? dayOf(new Date(Date.parse(dayOf(t.lastActivity)) + maxOf.get(t.stage) * DAY).toISOString()) : null);
  const waves = [];
  for (const s of wf.stages.filter((x) => x.maxDays)) {
    const byDay = new Map();
    for (const t of live) {
      if (t.stage !== s.id || !t.lastActivity || isPlanned(t, today)) continue;
      const day = dayOf(t.lastActivity);
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(t);
    }
    for (const [since, group] of byDay) {
      if (group.length < WAVE_MIN || (100 * group.length) / live.length < wf.health.amberPct) continue;
      const id = `${s.id}@${since}`;
      for (const t of group) t.wave = id;
      const lateFrom = limitDay(group[0]);
      const lateThen = live.filter((t) => t.score > 0 || (limitDay(t) !== null && limitDay(t) <= lateFrom)).length;
      waves.push({ id, stage: s.id, name: s.name, since, count: group.length, days: s.maxDays, lateFrom, passed: lateFrom <= today, latePctThen: Math.round((1000 * lateThen) / live.length) / 10 });
    }
  }
  return waves.sort((a, b) => (a.lateFrom < b.lateFrom ? -1 : a.lateFrom > b.lateFrom ? 1 : b.count - a.count));
}

/* ------------------------------------------------------------------ Markdown */

const cell = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
const head = (title, d, project) => `---\nid: pm-${project ?? 'portfolio'}\ntype: derived\ngenerated_by: mg pm digest\nnewest_source_event: ${d.newestEvent ?? 'none'}\n---\n# ${title}\n\n> Sinh tự động từ ticket, nhật ký tiến độ và plan. Không sửa tay: chạy \`mg pm digest --write\`. Ticket chỉ có LỊCH SỬ, nên trạng thái hiện tại được SUY ra từ dòng cuối; chỗ không suy được ghi "không rõ".\n`;

function freshnessTable(d) {
  const rows = d.backlogFreshness.map((f) => `| ${f.prefix} | ${f.lastSyncAt ? dayOf(f.lastSyncAt) : 'chưa từng'} | ${f.stale ? `quá ${d.limits.dataStaleHours} giờ: số liệu có thể đã cũ` : 'mới'} |`);
  return rows.length ? `## Độ mới của dữ liệu ticket\n\n| Khoá | Lần đồng bộ cuối | Tình trạng |\n|---|---|---|\n${rows.join('\n')}\n` : '';
}

function attentionList(items, limit) {
  if (!items.length) return '_Không có mục nào bị cờ._\n';
  return items.slice(0, limit).map((a) => `- **${a.key}** (${a.project}, điểm ${a.score}) ${cell(a.title)}\n${a.flags.map((f) => `  - ${f.rule}: ${cell(f.evidence)}`).join('\n')}`).join('\n') + '\n';
}

const longWaitingText = (p) => p.longWaiting.byStage.map((s) => `${cell(s.name)} ${s.count} ticket quá ${s.days} ngày`).join('; ');
const dormantText = (p) => p.dormant.byStage.map((s) => `${cell(s.name)} ${s.count} ticket không ai đụng quá ${s.days} ngày`).join('; ');
const waveSection = (projects) => `## Cả loạt ticket cùng chạm giới hạn\n\nNhiều ticket cùng cập nhật một ngày sẽ cùng quá hạn một ngày. Hỏi nhóm: chúng đang chờ một đợt release, hay đã xong mà chưa đóng?\n\n${projects.flatMap((p) => p.waves.map((w) => `- ${p.project}: ${w.count} ticket ở bước ${cell(w.name)} cùng cập nhật ngày ${w.since}, ${w.passed ? `đã quá giới hạn ${w.days} ngày từ ${w.lateFrom}` : `quá giới hạn ${w.days} ngày từ ${w.lateFrom} (nếu không ai cập nhật, khi đó ${w.latePctThen}% ticket bị trễ, hiện ${p.healthDetail.latePct}%)`}`)).join('\n')}\n`;

export function renderDigestMarkdown(d, { project = null } = {}) {
  if (project) return renderProject(d, d.projects.find((p) => p.project === project));
  const rows = d.projects.map((p) => `| ${p.project} | ${p.health} | ${p.healthDetail.live} | ${p.healthDetail.late} (${p.healthDetail.latePct}%) | ${p.counts.active + p.counts.waiting} | ${p.counts.todo} | ${p.counts.resolved + p.counts.staged + p.counts['release-ready']} | ${p.progress.last ? `${p.progress.last.date} ${p.progress.last.status}` : 'chưa có'} | ${p.flags.map((f) => f.rule).join(', ') || '-'} |`);
  const parts = [head('Tổng quan danh mục dự án', d, null), freshnessTable(d)];
  parts.push(`## Dự án\n\nSức khoẻ = tỷ lệ ticket đang sống bị trễ so với giới hạn của từng bước (đỏ từ ${d.projects[0]?.healthDetail.redPct ?? '-'}%, vàng từ ${d.projects[0]?.healthDetail.amberPct ?? '-'}%, chỉnh trong workflow).\n\n| Dự án | Sức khoẻ | Ticket sống | Bị trễ | Đang làm hoặc chờ review | Chưa làm | Đã xong dev, STG hoặc chờ PROD | Tiến độ cuối | Cờ dự án |\n|---|---|---|---|---|---|---|---|---|\n${rows.join('\n') || '| (không có dữ liệu) | | | | | | | | |'}\n`);
  parts.push(`## Cần chú ý (xếp theo điểm, rồi theo mã)\n\n${attentionList(d.attention, 15)}`);
  const waving = d.projects.filter((p) => p.waves.length > 0);
  if (waving.length) parts.push(waveSection(waving));
  const waiting = d.projects.filter((p) => p.longWaiting.total > 0);
  if (waiting.length) parts.push(`## Chờ quá lâu (không tính vào sức khoẻ)\n\n${waiting.map((p) => `- ${p.project}: ${longWaitingText(p)}`).join('\n')}\n`);
  const sleeping = d.projects.filter((p) => p.dormant.total > 0);
  if (sleeping.length) parts.push(`## Bỏ quên khi chưa làm (không tính vào sức khoẻ)\n\n${sleeping.map((p) => `- ${p.project}: ${dormantText(p)}`).join('\n')}\n`);
  const projectFlags = d.projects.flatMap((p) => p.flags.map((f) => `- ${p.project}: ${f.rule} — ${cell(f.evidence)}`));
  if (projectFlags.length) parts.push(`## Cờ cấp dự án\n\n${projectFlags.join('\n')}\n`);
  if (d.unregistered.length) parts.push(`## Khoá ticket chưa có trong sổ dự án\n\n${d.unregistered.map((u) => `- ${u.prefix}: ${u.tickets} ticket (thêm vào projects/00-project-registry.md để được tính vào dự án)`).join('\n')}\n`);
  if (d.unreadable) parts.push(`## Không đọc được\n\n${d.unreadable} file ticket không đọc được (rỗng hoặc sai dạng).\n`);
  if (d.notes.length) parts.push(`## Ghi chú\n\n${d.notes.map((n) => `- ${cell(n)}`).join('\n')}\n`);
  return `${parts.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

function renderProject(d, p) {
  if (!p) return '';
  const own = { ...d, backlogFreshness: d.backlogFreshness.filter((f) => p.prefixes.includes(f.prefix)) };
  const open = p.tickets.filter((t) => t.statusClass !== 'closed' && t.statusClass !== 'cancelled');
  const rows = open.map((t) => `| ${t.key} | ${cell(t.title)} | ${t.status}${t.statusInferred ? ' (suy ra)' : ''} | ${t.assignee ?? 'không rõ'} | ${t.due ?? '-'} | ${t.milestone ?? '-'} | ${dayOf(t.lastActivity) ?? '-'} | ${t.flags.map((f) => f.rule).join(', ') || '-'} |`);
  const c = p.counts;
  return `${[
    head(`Dự án ${p.project}`, d, p.project),
    `Sức khoẻ: **${p.health}** (${p.healthDetail.reason}). Tổng ${c.total} ticket, ${p.healthDetail.live} đang sống, ${p.healthDetail.late} bị trễ. Theo bước:\n\n${p.byStage.filter((s) => s.count > 0).map((s) => `- ${s.name}: ${s.count}${s.maxDays ? ` (giới hạn ${s.maxDays} ngày)` : ''}`).join('\n')}${c.unknown ? `\n- Chưa thuộc bước nào: ${c.unknown}` : ''}\n\nPlan đang mở: ${p.openPlans}.${p.flags.some((f) => f.rule === 'data-stale') ? `\n\n> Dữ liệu ticket chỉ tính đến ${p.asOf.slice(0, 10)}: các cờ quá hạn và im lặng được tính theo ngày đó, không phải hôm nay. Chạy \`mg pm refresh\` để lấy dữ liệu mới.` : ''}`,
    freshnessTable(own),
    `## Tiến độ\n\n${p.progress.last ? `Dòng cuối ${p.progress.last.date} (${p.progress.last.status}): ${cell(p.progress.last.text)}` : 'Chưa có dòng tiến độ nào (mg progress add).'}\n${p.flags.map((f) => `- ${f.rule}: ${cell(f.evidence)}`).join('\n')}`,
    `## Cần chú ý\n\n${attentionList(d.attention.filter((a) => a.project === p.project), 20)}${p.longWaiting.total ? `\nChờ quá lâu, không tính vào sức khoẻ: ${longWaitingText(p)}.\n` : ''}${p.dormant.total ? `\nBỏ quên khi chưa làm, không tính vào sức khoẻ: ${dormantText(p)}.` : ''}`,
    ...(p.waves.length ? [waveSection([p])] : []),
    `## Ticket chưa xong\n\n| Mã | Tên | Trạng thái | Người làm | Hạn | Mốc | Hoạt động cuối | Cờ |\n|---|---|---|---|---|---|---|---|\n${rows.join('\n') || '| (không có) | | | | | | | |'}`,
  ].join('\n\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

/** Writes `derived/pm/portfolio.md` and `derived/pm/<project>.md`, but only the files whose content changed. */
export function writeDigest(root, d) {
  const out = { written: [], unchanged: [] };
  const files = [['derived/pm/portfolio.md', renderDigestMarkdown(d)], ...d.projects.map((p) => [`derived/pm/${p.project}.md`, renderProject(d, p)])];
  for (const [rel, text] of files) {
    const file = path.join(root, rel);
    if (existsSync(file) && readFileSync(file, 'utf8') === text) { out.unchanged.push(rel); continue; }
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    out.written.push(rel);
  }
  return out;
}
