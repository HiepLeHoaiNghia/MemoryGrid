// plan: plans/261222-pm-open-list/plan.md (Phase 1)
// living-docs-exempt — internal library of the pm feature group; documented in docs/features/pm/pm-auto-refresh/feature.md.
//
// The activity feed of Backlog does not tell everything: a ticket nobody touched since the first sync has no file, a ticket put on somebody when it was created has no
// assignee line, and some status changes never reach the feed. So after a sync the vault is compared with the whole list of open tickets of each project (`get_issues`):
//   - a ticket the vault does not have gets a file: its creation, and its state as of its last update;
//   - a ticket that differs gets ONE line per correction, for example  - <when> | l<epoch> | updated | <who> | status <old>→<new> (live, read at sync)
//   - a ticket the vault holds as open and the list does not have is read on its own (`get_issue`): closed, cancelled or deleted since.
// A correction of the status is dated by the last update on Backlog, never before the last line of the file, so it decides the current status. Any other correction carries
// the time of the last line: learning who holds a ticket is not activity and must not restart its waiting time (nor be dropped by the 30-day rule for closed tickets).
// A second run finds the vault in agreement and writes nothing. What could not be read is said in `notes` and `unread`, never guessed. Nothing is written to Backlog.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { buildDigest } from './digest.mjs';
import { loadWorkflows, resolveWorkflow, compileWorkflow } from './workflow.mjs';
import { mergeTicket, derivedDir, readState, createMcpClient, withRetry, TruncatedError, STANDARD_STATUS, DEFAULT_MCP_URL } from '../mg-cli/lib/timeline.mjs';
import { clip, line, atomicWrite } from '../mg-cli/lib/line-format.mjs';

const TAG = '(live, read at sync)';
/** The server cuts an answer near 200,000 characters: 20 issues with their descriptions usually fit. A page that is cut is asked again at half the size. */
const PAGE = 20;
const CLOSED_ID = '4';
const DONE = new Set(['closed', 'cancelled']);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const oneLine = (v) => String(v?.message ?? v).replace(/\s+/g, ' ').slice(0, 160);
const SECTION = '## Dòng thời gian';
const lastTimestamp = (text) => text.slice(text.lastIndexOf(SECTION)).split('\n').map((l) => (/^- (\d{4}-\d{2}-\d{2}T\S+) \|/.exec(l) ?? [])[1] ?? '').filter(Boolean).sort().pop() ?? '';
const stamp = (v, fallback) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v) : fallback).toISOString().replace(/\.\d+Z$/, 'Z');
const day = (v) => /^\d{4}-\d{2}-\d{2}/.exec(v ?? '')?.[0] ?? null;
/** A milestone name as this file writes and compares it: no separator of the log inside, short enough for the date to fit on the same line. */
const shortName = (name) => clip(String(name ?? '').replace(/[|→]/g, ' '), 40) || null;

/** Every issue that answers `query`, by key, until `enough`. An issue too large to be answered even alone is counted in `unread`. */
async function listIssues(call, query, enough = () => false) {
  const found = new Map();
  let unread = 0;
  let size = PAGE;
  for (let offset = 0; ;) {
    let page;
    try {
      page = await call('get_issues', { ...query, count: size, offset });
    } catch (err) {
      if (!(err instanceof TruncatedError)) throw err;
      if (size > 1) { size = Math.floor(size / 2); continue; }
      unread++;
      offset++;
      size = PAGE;
      continue;
    }
    for (const issue of page) found.set(issue.issueKey, issue);
    if (page.length < size || enough(found)) return { found, unread };
    offset += page.length;
    size = PAGE;
  }
}

/** What the log line has to say so that the vault reads like Backlog. One body per line: a stored line is clipped at 160 characters. */
function corrections(t, issue, ignore) {
  const status = issue.status.name;
  const statusChanged = status !== t.status && !ignore.has(status);
  const bodies = statusChanged ? [`status ${t.status === 'không rõ' ? '' : t.status}→${status} ${TAG}`] : [];
  if (issue.assignee !== undefined && (issue.assignee?.name ?? null) !== t.assignee) bodies.push(`assignee ${t.assignee ?? '(none)'}→${issue.assignee?.name ?? '(none)'} ${TAG}`);
  if (issue.dueDate !== undefined && day(issue.dueDate) !== t.due) bodies.push(`Due date →${day(issue.dueDate) ?? ''} ${TAG}`);
  if (Array.isArray(issue.milestone)) {
    const name = shortName(issue.milestone.map((m) => m?.name ?? '').filter(Boolean).join(', '));
    const release = issue.milestone.map((m) => day(m?.releaseDueDate)).filter(Boolean).sort().pop() ?? null;
    // Always together, name first: a new milestone clears the release date of the one before.
    if (name !== shortName(t.milestone) || release !== t.release) bodies.push(`Milestone →${name ?? ''} ${TAG}${release ? ` | Release date →${release} ${TAG}` : ''}`);
  }
  return { statusChanged, bodies };
}

const NEW_TICKET = { status: null, assignee: null, due: null, milestone: null, release: null };

/**
 * @param {{ root: string, now?: Date, project?: string|null, call: (tool: string, args: object) => Promise<any>, log?: (m: string) => void }} p `call` runs one reading tool
 * @returns {Promise<{ checked: number, changed: number, added: number, unread: number, dropped: number, notes: string[] }>} `checked` = tickets Backlog answered for
 */
export async function reconcile({ root, now = new Date(), project = null, call, log = () => {} }) {
  const out = { checked: 0, changed: 0, added: 0, unread: 0, dropped: 0, notes: [] };
  const state = readState(root);
  const store = loadWorkflows(root);

  const write = (key, events) => {
    const prefix = key.split('-')[0];
    const file = path.join(derivedDir(root), prefix, `${key}.md`);
    const existing = existsSync(file) ? readFileSync(file, 'utf8') : null;
    let tick = 0;
    const lines = events(existing).map(({ ts, kind = 'updated', actor, body, ...extra }) => {
      tick = Math.max(tick + 1, Date.parse(ts));
      while (existing?.includes(`| l${tick} |`)) tick += 1; // two corrections at the same time are two lines
      return { id: 0, token: `l${tick}`, ts, kind, key, project: prefix, actor: '', line: line(ts, `l${tick}`, kind, actor, body).text, summary: '', description: null, ...extra };
    });
    if (!lines.length) return;
    const result = mergeTicket({ key, project: prefix, existing, events: lines, now });
    out.dropped += result.dropped ?? 0;
    if (!result.changed) return;
    atomicWrite(file, result.content);
    out[existing ? 'changed' : 'added'] += 1;
  };

  let lookup;
  const settle = (key, t, issue) => {
    if (typeof issue?.status?.name !== 'string' || !issue.status.name) { out.unread++; log(`${key}: the answer names no status`); return; }
    out.checked++;
    const actor = issue.updatedUser?.name ?? 'live';
    const updated = stamp(issue.updated, now);
    write(key, (existing) => {
      const { statusChanged, bodies } = corrections(t ?? NEW_TICKET, issue, lookup.ignore);
      if (!existing) {
        // `id: 1` lets the text of the ticket in; any activity of the feed has a higher id and replaces it.
        const created = { ts: stamp(issue.created, now), kind: 'created', actor: issue.createdUser?.name, body: 'tạo ticket', id: 1, summary: String(issue.summary ?? ''), description: String(issue.description ?? '') };
        return [created, ...bodies.map((body) => ({ ts: updated, actor, body: body.replace('status null→', 'status →') }))];
      }
      const last = lastTimestamp(existing);
      const ts = last && (!statusChanged || last > updated) ? last : updated;
      return bodies.map((body) => ({ ts, actor, body }));
    });
  };

  /** The status names of a project by id. The feed only names a status when a ticket enters it; when Backlog counts more tickets than these hold, the missing ones are looked up once and remembered. */
  const statusNames = async (projectId, prefix) => {
    const names = { ...STANDARD_STATUS, ...state.projects[prefix].maps?.status };
    const all = Number((await call('count_issues', { projectId: [projectId] }))?.count);
    const known = Number((await call('count_issues', { projectId: [projectId], statusId: Object.keys(names).map(Number) }))?.count);
    if (!(all > known)) return names;
    const isNew = (i) => i.status?.id && names[i.status.id] === undefined;
    const { found } = await listIssues(call, { projectId: [projectId], sort: 'updated', order: 'desc' }, (seen) => [...seen.values()].filter(isNew).length >= all - known);
    const fresh = Object.fromEntries([...found.values()].filter(isNew).map((i) => [i.status.id, i.status.name]));
    const latest = readState(root); // the sync wrote it a moment ago
    latest.projects[prefix].maps = { user: {}, ...latest.projects[prefix].maps, status: { ...names, ...fresh } };
    atomicWrite(path.join(derivedDir(root), '_state.json'), `${JSON.stringify(latest, null, 2)}\n`);
    return { ...names, ...fresh };
  };

  for (const p of buildDigest({ root, now, project }).projects) {
    lookup = compileWorkflow(resolveWorkflow(store, p.project));
    const isDone = (name) => DONE.has(lookup.stageOf(name)?.kind);
    for (const prefix of p.prefixes.filter((k) => state.projects?.[k])) {
      const mine = new Map(p.tickets.filter((t) => t.key.startsWith(`${prefix}-`)).map((t) => [t.key, t]));
      let listed;
      try {
        const { id } = await call('get_project', { projectKey: prefix });
        const statuses = await statusNames(id, prefix);
        const open = Object.keys(statuses).filter((s) => s !== CLOSED_ID && !isDone(statuses[s])).map(Number);
        listed = await listIssues(call, { projectId: [id], statusId: open, sort: 'created', order: 'asc' });
      } catch (err) {
        out.notes.push(`${prefix}: the list of open tickets was not read (${oneLine(err)}); its tickets stay as they were`);
        continue;
      }
      out.unread += listed.unread;
      for (const [key, issue] of listed.found) settle(key, mine.get(key), issue);
      for (const [key, t] of mine) {
        if (listed.found.has(key) || DONE.has(t.statusClass)) continue;
        let issue;
        try {
          issue = await call('get_issue', { issueKey: key });
        } catch (err) {
          if (/no such issue/i.test(String(err?.message))) write(key, () => [{ ts: stamp(null, now), kind: 'deleted', actor: 'live', body: `ticket deleted in Backlog ${TAG}`, deleted: true }]);
          else { out.unread++; log(`${key}: Backlog did not answer (${oneLine(err)})`); }
          continue;
        }
        settle(key, t, issue);
      }
    }
  }
  return out;
}

/** The real thing: one connection to the Backlog MCP server, a pause between the calls, a wait when it says "too many requests". */
export async function reconcileFromBacklog({ mcpUrl = process.env.MG_BACKLOG_MCP_URL || DEFAULT_MCP_URL, sleepMs = 200, rateLimitWaitMs = 60_000, log = () => {}, ...rest }) {
  const client = await createMcpClient(mcpUrl);
  const call = async (tool, args) => {
    if (sleepMs) await sleep(sleepMs);
    return withRetry(() => client.callTool(tool, args), { rateLimitWaitMs, log });
  };
  return reconcile({ ...rest, log, call });
}
