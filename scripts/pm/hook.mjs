// plan: plans/261219-pm-preset/plan.md (Phase 2, T8)
// living-docs-exempt — internal library of the pm feature group; documented in docs/features/pm/pm-auto-refresh/feature.md.
//
// What a SessionStart hook does for the PM: (1) starts a refresh in the background (never waits for it), and (2) returns two lines about the
// digest that already exists on disk. Both are silent in a folder that is not a vault with tickets, and neither can throw.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run-refresh.sh');
const hasTickets = (root) => existsSync(path.join(root, 'projects', '00-project-registry.md')) && existsSync(path.join(root, 'derived', 'backlog'));

/** Starts `run-refresh.sh --local --if-stale 10m` detached: it rebuilds the digest from what is on disk and never asks Backlog (a network sync rewrites tracked ticket files in whatever checkout the session is in; it runs on request, through pm_refresh). Returns true when it started one. */
export function spawnPmRefresh(root, env = process.env, { every = '10m', run = RUN } = {}) {
  try {
    if (env.MG_PM_REFRESH === 'off' || !hasTickets(root) || !existsSync(run)) return false;
    const child = spawn('bash', [run, '--local', '--if-stale', every], { detached: true, stdio: 'ignore', env: { ...env, MG_PM_ROOT: root } });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/** Two lines about derived/pm/portfolio.md, or '' when there is none. */
export function pmBrief(root) {
  try {
    const file = path.join(root, 'derived', 'pm', 'portfolio.md');
    if (!hasTickets(root) || !existsSync(file)) return '';
    const text = readFileSync(file, 'utf8');
    const rows = [...text.matchAll(/^\| ([a-z0-9-]+) \| (red|amber|green) \|/gm)].map((m) => `${m[1]} ${m[2]}`);
    if (!rows.length) return '';
    const stale = /quá \d+ giờ/.test(text);
    return `PM: ${rows.join(', ')}. Chi tiết: derived/pm/portfolio.md (mg pm digest).${stale ? ' Dữ liệu ticket đã cũ: mg pm refresh.' : ''}`;
  } catch {
    return '';
  }
}
