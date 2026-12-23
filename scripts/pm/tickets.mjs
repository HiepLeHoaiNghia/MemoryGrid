// plan: plans/261219-pm-preset/plan.md (Phase 1, T1 and T5)
// living-docs-exempt — internal library of the pm feature group; documented in docs/features/pm/pm-portfolio-digest/feature.md.
//
// Reads the ticket history files that `mg timeline sync` writes (`derived/backlog/<PREFIX>/<KEY>.md`). The file is a LOG, not a state: it holds no
// current status, assignee or priority. This reader DERIVES what the log can say (the last `status A→B`, the last `assignee A→B`, the last
// `Due date →D`, the last `Milestone →M`) and says "inferred" or "unknown" for the rest. It never invents a value and never throws.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { parseLine, byTsToken } from '../mg-cli/lib/timeline-retention.mjs';
import { DEFAULT_WORKFLOW, KIND_CLASS, compileWorkflow } from './workflow.mjs';

const DEFAULT_LOOKUP = compileWorkflow(DEFAULT_WORKFLOW);
/** Classes where the time rules do not apply to the ticket: it is paused, or it is no longer the developer's to move. */
export const FINISHED = new Set(['resolved', 'staged', 'release-ready', 'closed', 'cancelled', 'paused']);
/** The classes whose due date is the developer's: a ticket waiting for a review or for QC is judged by the limit of its stage, not by its due date. */
export const DUE_CLASSES = new Set(['todo', 'active']);

const SECTION = '## Dòng thời gian';
const HEAD_RE = /^# (\S+) (.*)$/m;
const field = (head, name) => new RegExp(`^${name}:\\s*(.+)$`, 'm').exec(head)?.[1]?.trim().replace(/^"|"$/g, '') ?? null;
const change = (part, name) => {
  const m = new RegExp(`^${name} (.*?)→(.*)$`).exec(part);
  return m ? m[2].replace(/ \((?:bulk|live)[^)]*\)$/, '').trim() : undefined;
};

/** @returns a ticket, or `{ unreadable: true, reason }`. Never throws. */
/** @param {{ lookup?: ReturnType<typeof compileWorkflow> }} opts the compiled workflow of the project; the built-in one when none is given. */
export function parseTicket(text, fileName = '', { lookup = DEFAULT_LOOKUP } = {}) {
  try {
    const src = String(text ?? '');
    if (!src.trim()) return { unreadable: true, reason: 'empty file', file: fileName };
    const fm = /^---\n([\s\S]*?)\n---/.exec(src);
    const at = src.indexOf(SECTION);
    if (!fm || at < 0) return { unreadable: true, reason: 'not a ticket history file (no frontmatter or no timeline)', file: fileName };
    const key = field(fm[1], 'key') ?? fileName.replace(/\.md$/, '');
    const head = HEAD_RE.exec(src.slice(fm[0].length));
    const events = [];
    let badLines = 0;
    for (const raw of src.slice(at + SECTION.length).split('\n')) {
      if (!raw.startsWith('- ')) continue;
      const e = parseLine(raw);
      if (e) events.push(e);
      else badLines += 1;
    }
    events.sort(byTsToken);
    const t = { key, project: field(fm[1], 'project') ?? key.split('-')[0], title: head ? head[2].trim() : '', status: 'Open', statusInferred: true, assignee: null, unassignedFrom: null, due: null, start: null, milestone: null, release: null, issueType: null, parent: null, estimatedHours: null };
    for (const e of events) {
      if (e.kind === 'correction') continue;
      for (const part of e.body.split(' | ')) {
        const status = change(part, 'status');
        if (status !== undefined) { if (!lookup.ignore.has(status)) { t.status = status; t.statusInferred = false; } continue; }
        const m = /^assignee (.*?)→(.*)$/.exec(part);
        if (m) {
          const from = m[1].trim();
          const to = m[2].replace(/ \((?:bulk|live)[^)]*\)$/, '').trim();
          t.assignee = to === '(none)' || to === '' ? null : to;
          t.unassignedFrom = t.assignee === null && from && from !== '(none)' ? from : null;
          continue;
        }
        const due = change(part, 'Due date');
        if (due !== undefined) { t.due = due || null; continue; }
        const start = change(part, 'Start date');
        if (start !== undefined) { t.start = start || null; continue; }
        const ms = change(part, 'Milestone');
        if (ms !== undefined) { t.milestone = ms || null; t.release = null; continue; } // the release date belonged to the milestone before
        const release = change(part, 'Release date');
        if (release !== undefined) { t.release = release || null; continue; }
        const type = change(part, 'Issue Type');
        if (type !== undefined) { t.issueType = type || null; continue; }
        const parent = change(part, 'Parent issue');
        if (parent !== undefined) { t.parent = parent || null; continue; }
        const est = change(part, 'Estimated Hours');
        if (est !== undefined) t.estimatedHours = est || null;
      }
    }
    t.deleted = events.some((e) => e.kind === 'deleted');
    t.historyComplete = events.some((e) => e.kind === 'created');
    if (t.statusInferred && !t.historyComplete) t.status = 'không rõ'; // the log starts after the ticket did: "Open" would be a guess
    const stage = lookup.stageOf(t.status);
    t.stage = stage?.id ?? null;
    t.statusClass = stage ? KIND_CLASS[stage.kind] : 'unknown';
    t.created = events.find((e) => e.kind === 'created')?.ts ?? events[0]?.ts ?? null;
    t.lastActivity = events.length ? events[events.length - 1].ts : null;
    t.events = events.length;
    t.badLines = badLines;
    return t;
  } catch (err) {
    return { unreadable: true, reason: `read failed: ${err.message}`, file: fileName };
  }
}

/** Every ticket file of one key prefix. A folder that does not exist gives an empty answer. */
export function readTickets(root, prefix, opts = {}) {
  const dir = path.join(root, 'derived', 'backlog', prefix);
  const out = { tickets: [], unreadable: [] };
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.md')).sort()) {
    let t;
    try {
      t = parseTicket(readFileSync(path.join(dir, name), 'utf8'), name, opts);
    } catch (err) {
      t = { unreadable: true, reason: err.message, file: name };
    }
    if (t.unreadable) out.unreadable.push({ file: `${prefix}/${name}`, reason: t.reason });
    else if (!t.deleted) out.tickets.push(t); // gone from Backlog: the file keeps the history, the PM has nothing to do with it any more
  }
  return out;
}

/** The key prefixes that have a folder under derived/backlog. */
export function backlogPrefixes(root) {
  const dir = path.join(root, 'derived', 'backlog');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
}

/**
 * The statuses the tickets of some key prefixes end in, with how many tickets and three examples each: what a PM is asked about before a workflow is saved. Reads only.
 * A ticket whose history does not start at its creation has no known status and is not counted.
 */
export function scanStatuses(root, prefixes, lookup = DEFAULT_LOOKUP) {
  const seen = new Map();
  for (const prefix of prefixes) {
    for (const t of readTickets(root, prefix, { lookup: { ignore: lookup.ignore, stageOf: () => null } }).tickets) {
      if (t.status === 'không rõ') continue;
      const u = seen.get(t.status) ?? { status: t.status, tickets: 0, examples: [] };
      u.tickets += 1;
      if (u.examples.length < 3) u.examples.push(t.key);
      seen.set(t.status, u);
    }
  }
  return [...seen.values()].sort((a, b) => b.tickets - a.tickets || (a.status < b.status ? -1 : 1));
}
