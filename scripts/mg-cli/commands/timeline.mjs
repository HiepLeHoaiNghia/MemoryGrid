// plan: plans/261122-backlog-ticket-index/plan.md (approved: APPROVE: build 261122-backlog-ticket-index)
// living-docs-exempt — mg-cli entry point, not a docs/features doc.
//
// mg timeline sync [--project=KEY ...] [--since-days=N] [--dry-run]
// mg timeline sync-github [--repo=owner/repo ...] [--since-days=N] [--dry-run]
// (the folder import moved to `mg source sync-folder`: plan-exempt — plans/261124-source-adapters/plan.md Phase 5, so the engine can ship it)
// mg timeline show [<key>] [--section=..] [--since=..] [--query=..] [--cap=N] [--all]
// mg timeline note <key> --summary=.. [--status=..] [--decision=.. ...] [--open=.. ...]
// mg timeline candidates [<key>] [--since=..] [--limit=N]
// mg timeline compact [--older-than-days=N] [--dry-run]
// mg timeline verify <key> [<key> ...]
// mg timeline status
//
// The ticket timeline lives in the vault (derived/backlog, derived/github) and is written only by the fetcher machine. See
// scripts/mg-cli/lib/timeline.mjs for the format and the rules (history only, never current state; secrets scanned before writing) and
// lib/timeline-retention.mjs for the stop, fold and correction rules. Subcommands are looked up in COMMANDS (a repo rule: no chains of if/else on a name).
import { hostname } from 'node:os';
import { parseArgs } from 'node:util';
import { dataRoot } from '../lib/project-registry.mjs';
import { createMcpClient, timelineStatus, readState, DEFAULT_SINCE_DAYS } from '../lib/timeline.mjs';
import { githubStatus, readGithubState, DEFAULT_SINCE_DAYS as GH_DEFAULT_SINCE_DAYS } from '../lib/timeline-github.mjs';
import { callRole } from '../lib/sources.mjs';
import { parseRef, boundKeys, loadItem, loadNotes, loadFacts, readLive, renderView, writeNote, findDecisionCandidates } from '../lib/timeline-view.mjs';
import { FOLD_AFTER_DAYS, STOP_AFTER_CLOSE_DAYS } from '../lib/timeline-retention.mjs';
import { assertFetcher, compactAll, verifyBacklogTicket, verifyGithubItem } from '../lib/timeline-maintenance.mjs';
import { readFolderState } from '../lib/source-folder.mjs';
import { connectionsFile, enabledSources } from '../lib/connections.mjs';

// plan-exempt — plans/261223-public-pm-ready/plan.md (Phase 3): the repository when it is its own vault, else the person's writable vault, the same folder `mg pm` reads
const DATA_ROOT = dataRoot(process.env);

const wholeDays = (raw, fallback, flag) => {
  const n = raw === undefined ? fallback : Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 3650) throw new Error(`${flag} must be a whole number of days, got "${raw}"`);
  return n;
};
const opts = (rest, options, allowPositionals = false) => parseArgs({ args: rest, allowPositionals, options });

// plan-exempt — plans/261124-source-adapters/plan.md: layered review round 3 (AC 8): a command that READS a source stops at a connection that is off, like `mg trace` does. No connections file means everything is on.
const needOn = (name) => {
  const enabled = enabledSources(connectionsFile());
  if (enabled && !enabled.has(name)) throw new Error(`the "${name}" connection is not enabled (mg source list): run mg source enable <name> first; nothing was read`);
};

const syncBacklog = async (rest) => {
  const { values } = opts(rest, { project: { type: 'string', multiple: true }, 'since-days': { type: 'string' }, 'dry-run': { type: 'boolean' }, rescan: { type: 'boolean' } });
  const dry = Boolean(values['dry-run']);
  needOn('backlog');
  const result = await callRole('backlog', 'comments', { root: DATA_ROOT, projectKeys: values.project, sinceDays: wholeDays(values['since-days'], DEFAULT_SINCE_DAYS, '--since-days'), dryRun: dry, rescan: Boolean(values.rescan), log: (m) => console.error(`  ${m}`) }); // plan-exempt — plans/261124-source-adapters/plan.md: the reader is the `sync` of the table row
  console.log(`${dry ? 'dry run: ' : ''}${result.pages} page(s) of the activity feed; newest activity id ${result.newestId}`);
  for (const [project, s] of Object.entries(result.projects)) {
    const dropped = s.dropped ? `; ${s.dropped} line(s) not added (ticket closed more than ${STOP_AFTER_CLOSE_DAYS} days)` : '';
    console.log(`  ${project}: ${s.events} new event line(s); ${s.written} ticket file(s) ${dry ? 'would be ' : ''}written, ${s.unchanged} unchanged${dropped}`);
  }
  const skipped = Object.entries(result.skippedTypes);
  if (skipped.length) console.log(`  skipped activity types (not history of a ticket): ${skipped.map(([t, n]) => `${t}×${n}`).join(', ')}`);
  if (result.oversize.length) console.log(`  UNREADABLE (too large for the server to send, so their lines are missing): activity ids ${result.oversize.join(', ')}`);
  if (result.bulkRead || result.bulkUnread) console.log(`  bulk updates: the status of ${result.bulkRead} ticket(s) was read from Backlog${result.bulkUnread ? `; ${result.bulkUnread} could not be read (their line says "bulk update" only)` : ''}`);
};

const syncGithub = async (rest) => {
  const { values } = opts(rest, { repo: { type: 'string', multiple: true }, 'since-days': { type: 'string' }, 'dry-run': { type: 'boolean' } });
  const dry = Boolean(values['dry-run']);
  needOn('github');
  const result = await callRole('github', 'comments', { root: DATA_ROOT, repos: values.repo, sinceDays: wholeDays(values['since-days'], GH_DEFAULT_SINCE_DAYS, '--since-days'), dryRun: dry, log: (m) => console.error(`  ${m}`) });
  for (const [repo, s] of Object.entries(result.repos)) {
    const dropped = s.dropped ? `; ${s.dropped} line(s) not added (item closed more than ${STOP_AFTER_CLOSE_DAYS} days)` : '';
    console.log(`${dry ? 'dry run: ' : ''}${repo}: ${s.items} item(s) read, ${s.lines} new line(s); ${s.written} file(s) ${dry ? 'would be ' : ''}written, ${s.unchanged} unchanged${dropped}`);
  }
};

/** When the history of an item was last synced, by source (a state whose time is read as `last_sync_at`). */
const SYNC_STATE = {
  backlog: (ref) => timelineStatus(DATA_ROOT).projects.find((p) => p.project === ref.project),
  github: (ref) => githubStatus(DATA_ROOT).repos.find((r) => r.repo === ref.repo),
  folder: (ref) => readFolderState(DATA_ROOT).scopes[ref.scope],
};

const show = async (rest) => {
  const { positionals, values } = opts(rest, { section: { type: 'string' }, since: { type: 'string' }, query: { type: 'string' }, cap: { type: 'string' }, all: { type: 'boolean' }, 'no-live': { type: 'boolean' }, plain: { type: 'boolean' } }, true);
  let binding = 'key do bạn nêu';
  let keyArg = positionals[0];
  if (!keyArg) {
    const b = boundKeys(DATA_ROOT, process.cwd());
    if (b.keys.length !== 1) throw new Error(b.keys.length ? `the branch "${b.branch}" names several tickets (${b.keys.join(', ')}): pass one key` : 'no key given and the current git branch names no known ticket: pass a key, for example ABC-2131 or gh:owner/repo#12');
    keyArg = b.keys[0];
    binding = `nhánh git "${b.branch}"`;
  }
  const ref = parseRef(keyArg);
  const cap = values.cap === undefined ? undefined : Number(values.cap);
  if (cap !== undefined && (!Number.isInteger(cap) || cap < 500)) throw new Error('--cap must be a whole number of characters, at least 500');
  // plan-exempt — plans/261124-source-adapters/plan.md: layered review round 2 (AC 8): a source whose connection is off is named, not read; a source without a sync state does not crash the view.
  const enabled = enabledSources(connectionsFile());
  if (enabled && !enabled.has(ref.source)) {
    console.log(`${ref.key}: the "${ref.source}" connection is not enabled (mg source list); its stored history and live state were not read`);
    return;
  }
  const state = Object.hasOwn(SYNC_STATE, ref.source) ? SYNC_STATE[ref.source](ref) : undefined;
  console.log(renderView({
    ref,
    item: loadItem(DATA_ROOT, ref),
    notes: loadNotes(DATA_ROOT, ref),
    facts: loadFacts(DATA_ROOT, ref),
    live: values['no-live'] ? { ok: false, skipped: true, at: new Date().toISOString(), reason: 'not read (--no-live)' } : await readLive(ref),
    syncedAt: state?.last_sync_at ?? null,
    binding,
    opts: { section: values.section, since: values.since, query: values.query, cap, all: values.all, plain: values.plain },
  }));
};

const note = async (rest) => {
  const { positionals, values } = opts(rest, { summary: { type: 'string' }, status: { type: 'string' }, decision: { type: 'string', multiple: true }, open: { type: 'string', multiple: true } }, true);
  if (!positionals[0]) throw new Error('usage: mg timeline note <key> --summary=<text> [--status=in-progress|blocked|completed] [--decision=<text> ...] [--open=<text> ...]');
  const r = writeNote(DATA_ROOT, parseRef(positionals[0]), { summary: values.summary, status: values.status, decisions: values.decision ?? [], open: values.open ?? [] });
  console.log(`note written (unreviewed, ${r.lines} line(s)): ${r.file}`);
};

const candidates = async (rest) => {
  const { positionals, values } = opts(rest, { since: { type: 'string' }, limit: { type: 'string' } }, true);
  const found = findDecisionCandidates(DATA_ROOT, { ref: positionals[0] ? parseRef(positionals[0]) : null, since: values.since ?? '', limit: values.limit ? Number(values.limit) : 30, enabled: enabledSources(connectionsFile()) });
  if (!found.length) console.log('no comment looks like a decision');
  for (const c of found) console.log(`- ${c.ts} ${c.key} ${c.token} (${c.actor}, ${c.hits} marker(s)): ${c.text}`);
  if (found.length) console.log('\nThese are hints, not decisions. To record one, the owner adds a fact with memory_kg_add: subject "<key>/<topic>", object "<what> | by <who> | why <reason> | src <key>#<token> | supersedes <old>", valid_from <date>.');
};

const compact = async (rest) => {
  const { values } = opts(rest, { 'older-than-days': { type: 'string' }, 'dry-run': { type: 'boolean' } });
  const dry = Boolean(values['dry-run']);
  const r = compactAll({ root: DATA_ROOT, olderThanDays: wholeDays(values['older-than-days'], FOLD_AFTER_DAYS, '--older-than-days'), dryRun: dry });
  console.log(`${dry ? 'dry run: ' : ''}${r.files} timeline file(s) read; ${r.changed} ${dry ? 'would be ' : ''}folded (${r.folded} line(s) into a summary block); ${r.kept} old comment line(s) that look like a decision stay as they are.`);
  if (r.changed) console.log('Git keeps the old lines: this makes the index and the context smaller, not the repository.');
};

const verify = async (rest) => {
  const { positionals } = opts(rest, {}, true);
  if (!positionals.length) throw new Error('usage: mg timeline verify <key> [<key> ...]   (reads the live comments and adds a correction line for each one edited or deleted at the source)');
  const refs = positionals.map(parseRef);
  for (const name of new Set(refs.map((r) => r.source))) needOn(name);
  const host = hostname();
  if (refs.some((r) => r.source === 'backlog')) assertFetcher(readState(DATA_ROOT), host, 'Backlog');
  if (refs.some((r) => r.source === 'github')) assertFetcher(readGithubState(DATA_ROOT), host, 'GitHub');
  let client;
  const verifiers = {
    backlog: async (ref) => verifyBacklogTicket({ root: DATA_ROOT, ref, client: (client ??= await createMcpClient()) }),
    github: async (ref) => verifyGithubItem({ root: DATA_ROOT, ref }),
  };
  // plan-exempt — plans/261124-source-adapters/plan.md: layered review fix. A key of a source that keeps no live comments to compare with (an exported folder) is refused before anything is read.
  const unverifiable = refs.find((r) => !Object.hasOwn(verifiers, r.source));
  if (unverifiable) throw new Error(`no verifier for source "${unverifiable.source}": ${unverifiable.key} cannot be compared with live comments`);
  for (const ref of refs) {
    const r = await verifiers[ref.source](ref);
    console.log(`${ref.key}: ${r.edited} edited and ${r.deleted} deleted comment(s) found; ${r.added} correction line(s) added${r.complete ? '' : ' (a comment was too large for the server to send, so deletions were not checked)'}`);
  }
};

const status = async () => {
  const st = timelineStatus(DATA_ROOT);
  const gh = githubStatus(DATA_ROOT);
  if (!st.projects.length && !gh.repos.length) {
    console.log('no timeline yet; run: mg timeline sync   or   mg timeline sync-github --repo=owner/repo');
    return;
  }
  if (st.projects.length) {
    console.log(`Backlog (fetcher machine: ${st.fetcher})`);
    for (const p of st.projects) console.log(`  ${p.project}: ${p.tickets} ticket file(s), last sync ${p.last_sync_at} (${p.age_minutes} min ago), feed cursor ${p.cursor}, backfill since ${p.since}`);
    if (st.oversize_activity_ids.length) console.log(`  ${st.oversize_activity_ids.length} activity(ies) were too large for the server to send and are missing from the timelines: ids ${st.oversize_activity_ids.join(', ')}`);
  }
  if (gh.repos.length) {
    console.log(`GitHub (fetcher machine: ${gh.fetcher})`);
    for (const r of gh.repos) console.log(`  ${r.repo}: ${r.items} item file(s), last sync ${r.last_sync_at} (${r.age_minutes} min ago), since ${r.since}`);
  }
  if (st.projects.some((p) => p.age_minutes > 30) || gh.repos.some((r) => r.age_minutes > 30)) console.log('  older than 30 minutes: run the sync before relying on it for a ticket you are about to work on');
  const old = compactAll({ root: DATA_ROOT, dryRun: true, enforceFetcher: false });
  if (old.changed) console.log(`  ${old.changed} file(s) have lines older than ${FOLD_AFTER_DAYS} days: run mg timeline compact`);
};

const COMMANDS = { sync: syncBacklog, 'sync-github': syncGithub, show, note, candidates, compact, verify, status };

export async function runTimelineCommand(sub, rest) {
  const run = Object.hasOwn(COMMANDS, sub) ? COMMANDS[sub] : null;
  if (!run) throw new Error(`unknown "mg timeline" subcommand: ${sub} (known: ${Object.keys(COMMANDS).join(', ')})`);
  return run(rest);
}
