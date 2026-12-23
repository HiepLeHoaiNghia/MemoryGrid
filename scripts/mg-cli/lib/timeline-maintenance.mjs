// plan: plans/261122-backlog-ticket-index/plan.md (Phase 2 retention and corrections, approved: APPROVE: build 261122-backlog-ticket-index)
// ADR: docs/decisions/2026-11-22-multi-machine-data-ownership-and-sync.md section 7
// living-docs-exempt — mg-cli host lib (reads and writes the MemoryGrid vault), not a docs/features doc.
//
// Maintenance of the timeline files, run by hand on the fetcher machine:
//   verifyBacklogTicket / verifyGithubItem   read the comments of ONE item live and add a `correction` line for every comment edited or deleted
//                                            at the source since it was recorded (the old line is never changed)
//   compactAll                               fold the lines older than 90 days into a summary block (rules in timeline-retention.mjs)
import { hostname } from 'node:os';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { TruncatedError, mergeTicket, readState } from './timeline.mjs';
import { editedBody, editToken, deleteToken, foldFile, parseLine, FOLD_AFTER_DAYS } from './timeline-retention.mjs';
import { createGh, mergeItem, readGithubState } from './timeline-github.mjs';
import { atomicWrite, cell, line, lineBody } from './line-format.mjs'; // plan-exempt — plans/261124-source-adapters/plan.md (Phase 5)
import { itemFile } from './timeline-view.mjs';
import { historyDirs } from './sources.mjs';
import { readFolderState } from './source-folder.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Only the machine that wrote a timeline may rewrite it (ADR section 1): a state with another fetcher refuses. */
export function assertFetcher(state, host, what) {
  if (state.fetcher && state.fetcher !== host) throw new Error(`the ${what} timeline is written only by its fetcher machine "${state.fetcher}", not "${host}"`);
}

/* ------------------------------------------------------------------ Backlog */

/** Every comment of a ticket, newest first by id. A page the server cuts is retried smaller; one comment alone too big makes the result incomplete. */
async function readAllComments(client, issueKey, sleepMs) {
  const all = [];
  let size = 50;
  let maxId;
  for (let first = true; ; first = false) {
    if (!first) await sleep(sleepMs);
    let rows;
    try {
      rows = await client.callTool('get_issue_comments', { issueKey, count: size, order: 'desc', ...(maxId ? { maxId } : {}) });
    } catch (err) {
      if (!(err instanceof TruncatedError)) throw err;
      if (size === 1) return { comments: all, complete: false };
      size = Math.max(1, Math.floor(size / 2));
      first = true;
      continue;
    }
    all.push(...rows);
    if (rows.length < size) return { comments: all, complete: true };
    maxId = rows[rows.length - 1].id - 1;
  }
}

const correctionEvent = (ref, ts, token, actor, body) => ({
  id: null,
  token,
  ts,
  kind: 'correction',
  key: ref.key,
  project: ref.project,
  actor,
  line: `- ${ts} | ${token} | correction | ${actor} | ${body}`,
  summary: '',
  description: null,
});

/**
 * Compares the standalone comments recorded in a ticket's file with the live comments (matched by the time they were written and the author).
 * An edited one (updated later than created) gets an `edited` correction dated at the edit; one that is no longer there gets a `deleted`
 * correction dated now. Deletions are only reported when every live comment could be read.
 * @returns {Promise<{edited:number, deleted:number, complete:boolean, added:number, changed:boolean}>}
 */
export async function verifyBacklogTicket({ root, ref, client, now = new Date(), sleepMs = 1000 }) {
  const file = itemFile(root, ref);
  if (!existsSync(file)) throw new Error(`no timeline file for ${ref.key}: run mg timeline sync first`);
  const existing = readFileSync(file, 'utf8');
  const recorded = existing.split('\n').map(parseLine).filter((l) => l && l.kind === 'comment');
  const { comments, complete } = await readAllComments(client, ref.key, sleepMs);
  const sameComment = (l, c) => l.ts === c.created && l.actor === cell(c.createdUser?.name ?? '');
  const events = [];
  let edited = 0;
  let deleted = 0;
  for (const c of comments) {
    const content = typeof c.content === 'string' ? c.content : '';
    const match = content ? recorded.find((l) => sameComment(l, c)) : null;
    if (match && c.updated && c.updated > c.created) {
      edited++;
      events.push(correctionEvent(ref, c.updated, editToken(c.id, c.updated), cell(c.updatedUser?.name ?? c.createdUser?.name ?? ''), editedBody(match.body, content)));
    }
  }
  if (complete) {
    for (const l of recorded.filter((r) => !comments.some((c) => sameComment(r, c)))) {
      deleted++;
      events.push(correctionEvent(ref, now.toISOString().replace(/\.\d+Z$/, "Z"), deleteToken(l.token), '-', lineBody(`the comment written ${l.ts} by ${l.actor} is no longer in Backlog (deleted); noticed ${now.toISOString().slice(0, 10)}`, 'correction')));
    }
  }
  const result = mergeTicket({ key: ref.key, project: ref.project, existing, events, now });
  if (result.changed) atomicWrite(file, result.content);
  return { edited, deleted, complete, added: result.added ?? 0, changed: result.changed };
}

/* ------------------------------------------------------------------ GitHub */

/** Same check for a GitHub issue or pull request, through `gh`. Comments missing from the file are added too (a catch-up). */
export async function verifyGithubItem({ root, ref, gh = createGh(), now = new Date(), sleepMs = 300 }) {
  const file = itemFile(root, ref);
  if (!existsSync(file)) throw new Error(`no timeline file for ${ref.key}: run mg timeline sync-github first`);
  const existing = readFileSync(file, 'utf8');
  const kind = (existing.match(/^kind: (\w+)$/m) ?? [])[1] ?? 'issue';
  const live = [];
  for (let p = 1; ; p++) {
    if (p > 1) await sleep(sleepMs);
    const rows = await gh(`repos/${ref.repo}/issues/${ref.number}/comments?per_page=100&page=${p}`);
    if (!Array.isArray(rows)) throw new Error('gh did not return a list of comments');
    live.push(...rows);
    if (rows.length < 100) break;
  }
  const liveIds = new Set(live.map((c) => `c${c.id}`));
  const lines = [];
  let edited = 0;
  let deleted = 0;
  for (const c of live) {
    lines.push(line(c.created_at, `c${c.id}`, 'comment', c.user?.login, c.body ?? ''));
    if (c.updated_at && c.updated_at > c.created_at) {
      edited++;
      lines.push({ ts: c.updated_at, token: editToken(c.id, c.updated_at), requires: `c${c.id}`, edit: { actor: c.user?.login, newFull: c.body ?? '' } });
    }
  }
  for (const l of existing.split('\n').map(parseLine).filter((x) => x && x.kind === 'comment' && !liveIds.has(x.token))) {
    deleted++;
    lines.push({ ...line(now.toISOString().replace(/\.\d+Z$/, "Z"), deleteToken(l.token), 'correction', '-', `the comment written ${l.ts} by ${l.actor} is no longer on GitHub (deleted); noticed ${now.toISOString().slice(0, 10)}`), requires: l.token });
  }
  const result = mergeItem({ repo: ref.repo, number: ref.number, kind, existing, issue: null, lines, now });
  if (result.changed) atomicWrite(file, result.content);
  return { edited, deleted, complete: true, added: result.added ?? 0, changed: result.changed };
}

/* ------------------------------------------------------------------ compact */

const files = (dir, out = []) => {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) files(p, out);
    else if (e.name.endsWith('.md') && !e.name.startsWith('_')) out.push(p);
  }
  return out;
};

/**
 * Folds the lines older than `olderThanDays` of every timeline file (Backlog and GitHub). Notes under derived/notes are not touched.
 * With `dryRun` nothing is written. Running it twice folds nothing the second time.
 */
export function compactAll({ root, olderThanDays = FOLD_AFTER_DAYS, dryRun = false, now = new Date(), host = hostname(), enforceFetcher = true }) {
  if (enforceFetcher) {
    assertFetcher(readState(root), host, 'Backlog');
    assertFetcher(readGithubState(root), host, 'GitHub');
    assertFetcher(readFolderState(root), host, 'folder'); // plan-exempt — plans/261124-source-adapters/plan.md: the folder history has a single writer machine too
  }
  const totals = { files: 0, changed: 0, folded: 0, kept: 0 };
  for (const f of historyDirs(root).flatMap((dir) => files(dir))) {
    totals.files++;
    const r = foldFile(readFileSync(f, 'utf8'), { now, olderThanDays });
    totals.kept += r.kept;
    if (!r.changed) continue;
    totals.changed++;
    totals.folded += r.folded;
    if (!dryRun) atomicWrite(f, r.content);
  }
  return totals;
}
