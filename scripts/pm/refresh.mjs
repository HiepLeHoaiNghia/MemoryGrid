// plan: plans/261219-pm-preset/plan.md (Phase 1, T8)
// living-docs-exempt — internal library of the pm feature group; documented in docs/features/pm/pm-auto-refresh/feature.md.
//
// One idempotent pass: (1) ask Backlog for what changed (skipped, and said so, when it is off or not reachable), (2) rebuild the digest, (3) write
// only the files whose content changed. It never throws: a hook that calls it must not break or slow the session it sits in. The throttle stamp
// lives OUTSIDE the vault (~/.cache/mg-pm), so a refresh that changes nothing leaves the tree clean.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { loadRegistry } from '../mg-cli/lib/project-registry.mjs';
import { checkoutKind } from '../mg-cli/lib/checkout-kind.mjs';
import { buildDigest, writeDigest } from './digest.mjs';

const DEFAULT_URL = 'http://127.0.0.1:3333/mcp';
/** One stamp per vault and per mode: a quick local rebuild after a commit must not hold back the network refresh of the next session. */
const stampFile = (stampDir, root, local) => path.join(stampDir, `${createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 12)}-${local ? 'local' : 'net'}.json`);
const message = (err) => String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 200);

/** The real sync: respects a connection that is switched off, probes the server for 2 s, then runs the Backlog adapter. */
async function defaultSync({ root, projectKeys, sinceDays }) {
  const [{ connectionsFile, enabledSources }, { callRole }] = await Promise.all([import('../mg-cli/lib/connections.mjs'), import('../mg-cli/lib/sources.mjs')]);
  const enabled = enabledSources(connectionsFile());
  if (enabled && !enabled.has('backlog')) throw new Error('the backlog connection is off (mg source list)');
  await fetch(process.env.MG_BACKLOG_MCP_URL || DEFAULT_URL, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(2000) });
  return callRole('backlog', 'comments', { root, projectKeys, sinceDays, dryRun: false, log: () => {} });
}

export async function refresh({ root, now = new Date(), local = false, ifStaleMs = 0, project = null, sinceDays = 30, sync = defaultSync, reconcile = null, stampDir = path.join(homedir(), '.cache', 'mg-pm') }) {
  const notes = [];
  try {
    const file = stampFile(stampDir, root, local);
    if (ifStaleMs > 0 && existsSync(file)) {
      const at = Date.parse(JSON.parse(readFileSync(file, 'utf8')).at);
      if (Number.isFinite(at) && now.getTime() - at < ifStaleMs) return { skipped: 'fresh', synced: { ok: false, skipped: 'fresh' }, written: [], unchanged: [], notes };
    }
    let synced = { ok: false, skipped: 'local' };
    if (!local && checkoutKind(root, process.env) === 'linked') {
      synced = { ok: false, skipped: 'worktree', reason: 'this folder is a linked worktree: a network sync would rewrite tracked ticket files in a branch checkout, so it runs only in the main clone' };
    } else if (!local) {
      const reg = loadRegistry(root);
      const keys = (reg.ok ? reg.projects : []).filter((p) => !project || p.project === project).flatMap((p) => p.sources.backlog ?? []).map((k) => String(k).toUpperCase());
      const projectKeys = [...new Set(keys)].sort();
      if (!projectKeys.length) synced = { ok: false, skipped: 'no-keys', reason: 'no Backlog key in the project registry' };
      else {
        try {
          synced = { ok: true, result: await sync({ root, projectKeys, sinceDays }) };
        } catch (err) {
          synced = { ok: false, skipped: 'unreachable', reason: message(err) };
          notes.push(`Backlog sync skipped: ${message(err)}`);
        }
      }
    }
    // After a sync that worked: ask Backlog about the late tickets (reading calls) and write what the log missed. A failure is a note: the digest is still written.
    let reconciled = null;
    if (synced.ok && reconcile) {
      try {
        reconciled = await reconcile({ root, now, project });
        notes.push(...(reconciled?.notes ?? []));
      } catch (err) {
        notes.push(`Reconcile with Backlog skipped: ${message(err)}`);
      }
    }
    const digest = buildDigest({ root, now, project });
    notes.push(...digest.notes);
    const out = digest.projects.length ? writeDigest(root, digest) : { written: [], unchanged: [] };
    try {
      mkdirSync(stampDir, { recursive: true });
      writeFileSync(file, JSON.stringify({ at: now.toISOString() }));
    } catch { /* a throttle that cannot be saved only means the next call runs again */ }
    return { synced, reconciled, written: out.written, unchanged: out.unchanged, notes, summary: digest.projects.map((p) => ({ project: p.project, health: p.health })) };
  } catch (err) {
    return { synced: { ok: false, skipped: 'error', reason: message(err) }, written: [], unchanged: [], notes: [...notes, `refresh failed: ${message(err)}`] };
  }
}
