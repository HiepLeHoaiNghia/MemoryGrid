// plan: plans/261122-backlog-ticket-index/plan.md (Phase 3, approved: APPROVE: build 261122-backlog-ticket-index)
// ADR: docs/decisions/2026-11-22-multi-machine-data-ownership-and-sync.md
// living-docs-exempt — mg-cli host lib (reads and writes the MemoryGrid vault), not a docs/features doc.
//
// GitHub issue and pull-request TIMELINE, the same idea as lib/timeline.mjs for Backlog: one Markdown file per item at
// derived/github/<owner>/<repo>/<number>.md, a `## Mô tả` section (title and body as of the newest read) and an append-only
// `## Dòng thời gian` (one short line per event, each with its own id token so a line is never written twice). History only:
// the file never says who holds the item or what its labels are NOW. Read through the `gh` CLI, which holds the credentials.
//
// Three reads per repository, each paged newest-first until it passes `since`:
//   issues?since=        the items (issues and pull requests) updated since, with title and body
//   issues/comments?since=  every comment on any item since
//   issues/events        repo-wide issue and PR events (closed, merged, assigned, labeled, renamed, commit references ...)
import { hostname } from 'node:os';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { NOTICE, MAX_DESCRIPTION_CHARS, redactBlock, readState as readBacklogState } from './timeline.mjs';
import { clip, redactLine, stripBlobs, atomicWrite, line } from './line-format.mjs'; // plan-exempt — plans/261124-source-adapters/plan.md (Phase 5): the line helpers moved out of this file
import { parseLine, byTsToken, filterAfterClose, readRetention, retentionFrontmatter, summarySection, descriptionEnd, editToken, editedBody } from './timeline-retention.mjs';

export const PER_PAGE = 100;
/** More than this many pages of events without reaching `since` means the window is too deep to read safely: the run stops instead of guessing. */
export const MAX_EVENT_PAGES = 30;
export const DEFAULT_SINCE_DAYS = 90;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const NAME_RE = /^[A-Za-z0-9_.-]+$/;

/** Events kept as timeline lines. Others (subscribed, mentioned, locked, ...) are not history of the item itself. */
const KEPT_EVENTS = new Set([
  'closed', 'reopened', 'merged', 'assigned', 'unassigned', 'labeled', 'unlabeled', 'renamed',
  'review_requested', 'review_request_removed', 'ready_for_review', 'convert_to_draft', 'head_ref_force_pushed', 'referenced',
]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const githubDir = (root) => path.join(root, 'derived', 'github');
const statePath = (root) => path.join(githubDir(root), '_state.json');
const itemPath = (root, repo, number) => path.join(githubDir(root), ...repo.split('/'), `${number}.md`);

export function readGithubState(root) {
  const file = statePath(root);
  if (!existsSync(file)) return { fetcher: null, repos: {} };
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** The default reader: `gh api <path>` returns JSON on stdout. gh holds the credentials; this module never sees a token. */
export function createGh({ bin = 'gh', timeoutMs = 60_000 } = {}) {
  return (apiPath) =>
    new Promise((resolve, reject) => {
      execFile(bin, ['api', apiPath], { maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs }, (err, stdout, stderr) => {
        if (err) return reject(new Error(`gh api ${apiPath.split('?')[0]} failed: ${String(stderr || err.message).trim().slice(0, 200)}`));
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error(`gh api ${apiPath.split('?')[0]} returned text that is not JSON`));
        }
      });
    });
}

const short = (sha) => String(sha ?? '').slice(0, 7);
const reason = (e) => (e.state_reason ? ` (${e.state_reason})` : '');
/** How each kept issue event reads in a timeline line, keyed by the event name. */
const EVENT_BODIES = {
  labeled: (e) => `label ${e.label?.name ?? ''}`,
  unlabeled: (e) => `label removed ${e.label?.name ?? ''}`,
  assigned: (e) => `assigned ${e.assignee?.login ?? ''}`,
  unassigned: (e) => `unassigned ${e.assignee?.login ?? ''}`,
  renamed: (e) => `renamed: ${e.rename?.from ?? ''}→${e.rename?.to ?? ''}`,
  review_requested: (e) => `review requested ${e.requested_reviewer?.login ?? e.requested_team?.name ?? ''}`,
  review_request_removed: (e) => `review request removed ${e.requested_reviewer?.login ?? ''}`,
  referenced: (e) => `commit ${short(e.commit_id)}`,
  closed: (e) => `closed${reason(e)}${e.commit_id ? ` by commit ${short(e.commit_id)}` : ''}`,
  merged: (e) => `merged${e.commit_id ? ` as commit ${short(e.commit_id)}` : ''}`,
  head_ref_force_pushed: () => 'branch force-pushed: earlier commit lines may no longer exist on the branch',
};
const eventBody = (e) => EVENT_BODIES[e.event]?.(e) ?? e.event;

/** Backlog keys found in a text, only for the project keys the Backlog timeline already knows (so "SHA-256" is not a ticket). */
function backlogKeys(text, projectKeys) {
  if (!projectKeys.length || !text) return [];
  const re = new RegExp(`\\b(?:${projectKeys.join('|')})-\\d+\\b`, 'g');
  return [...new Set(String(text).match(re) ?? [])];
}

/* ------------------------------------------------------------------ one item file */

function parseItemFile(text) {
  const rows = text.split('\n');
  const t = rows.findIndex((l) => l === '## Dòng thời gian');
  const d = rows.findIndex((l) => l === '## Mô tả');
  const h1 = rows.find((l) => l.startsWith('# '));
  return {
    timeline: t === -1 ? [] : rows.slice(t + 1).filter((l) => l.startsWith('- ')),
    description: d === -1 ? '' : rows.slice(d + 1, descriptionEnd(rows)).join('\n').trim(),
    title: h1 ? h1.replace(/^# \S+ ?/, '') : '',
    descUpdatedAt: (text.match(/^desc_updated_at: "?([^"\n]*)"?$/m) ?? [])[1] ?? '',
    retention: readRetention(text),
  };
}

/** A comment that was edited since it was written: a candidate correction, kept only when the comment's own line was recorded earlier. */
export const editCandidate = (c) => ({
  ts: c.updated_at,
  token: editToken(c.id, c.updated_at),
  requires: `c${c.id}`,
  edit: { actor: c.user?.login, newFull: stripBlobs(c.body ?? '') },
});

/**
 * Merges new lines (and, when newer, the title and body) into an item's file. Existing lines are kept verbatim. A fresh line is skipped when its
 * token is already there, when it is not later than the fold horizon, or (a correction) when the line it corrects was never recorded. A line later
 * than 30 days after the item was closed is dropped and counted, unless it reopens the item or is a correction (timeline-retention.mjs).
 */
export function mergeItem({ repo, number, kind, existing, issue, lines, now }) {
  const prev = existing ? parseItemFile(existing) : { timeline: [], description: '', title: '', descUpdatedAt: '', retention: { foldedUntil: '', summary: null, deletedAt: '' } };
  const prevParsed = prev.timeline.map(parseLine).filter(Boolean);
  const known = new Set(prevParsed.map((l) => l.token));
  const bodyOf = new Map(prevParsed.map((l) => [l.token, l.body]));
  const horizon = prev.retention.foldedUntil;
  const wanted = lines.filter((l) => !known.has(l.token) && !(horizon && l.ts <= horizon) && (!l.requires || known.has(l.requires)));
  const finalText = (l) => (l.edit ? line(l.ts, l.token, 'correction', l.edit.actor, editedBody(bodyOf.get(l.requires), l.edit.newFull)).text : l.text);
  const { accepted, dropped } = filterAfterClose({ existing: prevParsed, fresh: wanted.map((l) => parseLine(finalText(l))), source: 'github' });
  let { description, title, descUpdatedAt } = prev;
  if (issue && (issue.updated_at ?? '') > prev.descUpdatedAt) {
    const body = stripBlobs(String(issue.body ?? ''));
    description = redactBlock(body.length > MAX_DESCRIPTION_CHARS ? `${body.slice(0, MAX_DESCRIPTION_CHARS)}\n\n[mô tả bị cắt ở ${MAX_DESCRIPTION_CHARS} ký tự]` : body);
    title = redactLine(clip(issue.title ?? '', 200));
    descUpdatedAt = issue.updated_at;
  }
  const headerChanged = description !== prev.description || title !== prev.title;
  if (existing && accepted.length === 0 && !headerChanged) return { changed: false, added: 0, dropped: dropped.length };
  const all = [...prev.timeline, ...accepted.map((l) => l.text)].sort((a, b) => byTsToken(parseLine(a), parseLine(b)));
  const hash = createHash('sha256').update(JSON.stringify({ title, description })).digest('hex').slice(0, 16);
  const key = `gh:${repo}#${number}`;
  const content =
    `---\n` +
    `notice: ${JSON.stringify(NOTICE)}\n` +
    `key: ${key}\n` +
    `status: derived\n` +
    `source: github\n` +
    `kind: ${kind}\n` +
    `repo: ${repo}\n` +
    `number: ${number}\n` +
    `desc_updated_at: ${JSON.stringify(descUpdatedAt)}\n` +
    `content_hash: ${hash}\n` +
    `indexed_at: ${JSON.stringify(now.toISOString())}\n` +
    `${retentionFrontmatter(prev.retention).map((l) => `${l}\n`).join('')}` +
    `---\n\n` +
    `# ${key} ${title}\n\n` +
    `## Mô tả\n\n${description}\n\n` +
    `${summarySection(prev.retention.summary)}` +
    `## Dòng thời gian\n\n${all.join('\n')}\n`;
  return { changed: true, added: accepted.length, dropped: dropped.length, content };
}

/* ------------------------------------------------------------------ paging */

async function pages(gh, buildPath, { stopWhen, maxPages = 1000, label }) {
  const out = [];
  for (let p = 1; ; p++) {
    if (p > maxPages) throw new Error(`${label}: more than ${maxPages} pages without reaching the start of the window; refusing to guess`);
    const rows = await gh(buildPath(p));
    if (!Array.isArray(rows)) throw new Error(`${label}: gh did not return a list`);
    out.push(...rows);
    if (rows.length < PER_PAGE) return out;
    if (stopWhen?.(rows[rows.length - 1])) return out;
  }
}

/**
 * @param {object} p
 * @param {string} p.root
 * @param {string[]} [p.repos]    owner/repo; default: the repositories recorded by an earlier run
 * @param {number} [p.sinceDays]  first read of a repository: how far back (default 90)
 */
export async function syncGithubTimeline({ root, repos, sinceDays = DEFAULT_SINCE_DAYS, dryRun = false, gh = createGh(), now = new Date(), host = hostname(), sleepMs = Number(process.env.MG_TIMELINE_SLEEP_MS ?? 300), log = () => {} }) {
  const state = readGithubState(root);
  if (state.fetcher && state.fetcher !== host) {
    throw new Error(`this timeline is written only by its fetcher machine "${state.fetcher}", not "${host}". Pull its files with git instead of syncing here.`);
  }
  const wanted = repos?.length ? repos : Object.keys(state.repos);
  if (!wanted.length) throw new Error('no repository given: pass --repo=owner/repo (it is remembered for the next run)');
  for (const r of wanted) {
    const [owner, name] = r.split('/');
    if (!REPO_RE.test(r) || !NAME_RE.test(owner) || !NAME_RE.test(name) || owner === '.' || owner === '..' || name === '.' || name === '..') throw new Error(`invalid repository "${r}": expected owner/repo`);
  }
  const projectKeys = Object.keys(readBacklogState(root).projects ?? {});
  const summary = {};
  const nextRepos = { ...state.repos };
  for (const repo of wanted) {
    const last = state.repos[repo]?.last_sync_at;
    const since = last ? new Date(new Date(last).getTime() - 3_600_000).toISOString() : new Date(now.getTime() - sinceDays * 86_400_000).toISOString();
    const q = encodeURIComponent(since).replace(/%3A/g, ':');
    const issues = await pages(gh, (p) => `repos/${repo}/issues?state=all&since=${q}&sort=updated&direction=desc&per_page=${PER_PAGE}&page=${p}`, { label: `${repo} issues` });
    await sleep(sleepMs);
    const comments = await pages(gh, (p) => `repos/${repo}/issues/comments?since=${q}&per_page=${PER_PAGE}&page=${p}`, { label: `${repo} comments` });
    await sleep(sleepMs);
    const events = (await pages(gh, (p) => `repos/${repo}/issues/events?per_page=${PER_PAGE}&page=${p}`, { label: `${repo} events`, maxPages: MAX_EVENT_PAGES, stopWhen: (e) => e.created_at < since })).filter((e) => e.created_at >= since);

    const items = new Map();
    const itemOf = (n) => {
      if (!items.has(n)) items.set(n, { issue: null, kind: 'issue', lines: [] });
      return items.get(n);
    };
    const addLinks = (it, text, ts) => {
      for (const k of backlogKeys(text, projectKeys)) it.lines.push(line(ts, `l${k}`, 'link', '-', `Backlog ${k}`));
    };
    for (const issue of issues) {
      const it = itemOf(issue.number);
      it.issue = issue;
      it.kind = issue.pull_request ? 'pr' : 'issue';
      it.lines.push(line(issue.created_at, `i${issue.number}`, 'opened', issue.user?.login, `${issue.pull_request ? 'PR' : 'issue'} opened`));
      addLinks(it, `${issue.title}\n${issue.body ?? ''}`, issue.created_at);
    }
    for (const c of comments) {
      const n = Number(String(c.issue_url ?? '').split('/').pop());
      if (!Number.isInteger(n)) continue;
      const it = itemOf(n);
      it.lines.push(line(c.created_at, `c${c.id}`, 'comment', c.user?.login, stripBlobs(c.body ?? '')));
      if (c.updated_at && c.updated_at > c.created_at) it.lines.push(editCandidate(c));
      addLinks(it, c.body, c.created_at);
    }
    for (const e of events) {
      if (!KEPT_EVENTS.has(e.event) || !e.issue?.number) continue;
      const it = itemOf(e.issue.number);
      if (!it.issue) it.kind = e.issue.pull_request ? 'pr' : 'issue';
      it.lines.push(line(e.created_at, `e${e.id}`, e.event, e.actor?.login, eventBody(e)));
    }

    const row = { items: 0, lines: 0, written: 0, unchanged: 0, dropped: 0 };
    for (const [number, it] of items) {
      const file = itemPath(root, repo, number);
      const result = mergeItem({ repo, number, kind: it.kind, existing: existsSync(file) ? readFileSync(file, 'utf8') : null, issue: it.issue, lines: it.lines, now });
      row.items++;
      row.lines += result.added ?? 0;
      row.dropped += result.dropped ?? 0;
      if (!result.changed) { row.unchanged++; continue; }
      row.written++;
      if (!dryRun) atomicWrite(file, result.content);
    }
    summary[repo] = row;
    nextRepos[repo] = { last_sync_at: now.toISOString(), since: state.repos[repo]?.since ?? since };
    log(`${repo}: ${row.items} item(s), ${row.lines} new line(s), ${row.written} file(s) written`);
  }
  // The state moves only after every repository of this run was read and written: a failure above leaves the old state, so the next run retries.
  if (!dryRun) atomicWrite(statePath(root), `${JSON.stringify({ fetcher: host, repos: nextRepos }, null, 2)}\n`);
  return { repos: summary };
}

/** Read-only: how old is each repository's last sync, and how many item files exist. */
export function githubStatus(root, now = new Date()) {
  const state = readGithubState(root);
  return {
    fetcher: state.fetcher,
    repos: Object.entries(state.repos).map(([repo, s]) => {
      const dir = path.join(githubDir(root), ...repo.split('/'));
      return {
        repo,
        last_sync_at: s.last_sync_at,
        age_minutes: Math.round((now.getTime() - new Date(s.last_sync_at).getTime()) / 60000),
        since: s.since,
        items: existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.md')).length : 0,
      };
    }),
  };
}
