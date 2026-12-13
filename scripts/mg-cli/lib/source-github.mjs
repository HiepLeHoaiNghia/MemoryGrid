// plan: plans/261124-source-adapters/plan.md (Phase 3b, approved: APPROVE: build 261124-source-adapters)
// living-docs-exempt — mg-cli host lib (reads GitHub through the gh CLI; writes nothing), not a docs/features doc.
//
// The `github` source: the check of a connection. The history reader (`mg timeline sync-github`) and the search of `mg trace` still sit in timeline-github.mjs
// and trace.mjs; this module holds only what a connection needs to be switched on. gh holds the credentials, so there is no credential variable.
import { createGh, syncGithubTimeline } from './timeline-github.mjs';
import { attempt, findPulls, repoOrder } from './trace.mjs';
import { projectsOfRepo, repoBelongsToTicket } from './project-registry.mjs';

const message = (err) => String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 200);
const REPO_RE = /^(?!\.{1,2}\/)[A-Za-z0-9_.-]+\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/; // plan-exempt — plans/261124-source-adapters/plan.md: the same shape as SOURCES.github.scopeShape (no `.` or `..` segment)

/** Named steps: gh is signed in, and each repository named in the settings can be read. `ctx.gh` is a test seam. */
export async function check(conn, ctx = {}) {
  const gh = ctx.gh ?? createGh();
  try {
    const me = await gh('user');
    const steps = [{ step: `gh is signed in${me?.login ? ` as ${me.login}` : ''}`, ok: true }];
    for (const repo of String(conn.settings?.repos ?? '').split(',').map((r) => r.trim()).filter(Boolean)) {
      if (!REPO_RE.test(repo)) {
        steps.push({ step: `"${repo}" is a repository name`, ok: false, fix: 'use owner/repo, separated by commas' });
        continue;
      }
      try {
        await gh(`repos/${repo}`);
        steps.push({ step: `it can read ${repo}`, ok: true });
      } catch (err) {
        steps.push({ step: `it can read ${repo}`, ok: false, fix: message(err) });
      }
    }
    return steps;
  } catch (err) {
    return [{ step: 'gh is signed in', ok: false, fix: `${message(err)}. Run: gh auth login` }];
  }
}

// plan-exempt — plans/261124-source-adapters/plan.md: layered review (ADR sections 1 and 2). The role functions of the `github` row, reached through `callRole` (lib/sources.mjs).

/**
 * Role `links`: the pull requests that name the key, for each owner of `ctx.owners`. Answers one `{ owner, ok, repos | error }` per owner, repositories ordered best first
 * (the ticket's own project first). A failing owner does not hide the others.
 */
export async function findLinks(ctx, key) {
  const { gh, owners, registry, re } = ctx;
  return Promise.all(owners.map(async (owner) => {
    const found = await attempt(async () => findPulls(gh, owner, key, re));
    if (found.ok) {
      for (const rp of found.repos) Object.assign(rp, { belongs: repoBelongsToTicket(registry, key, rp.repo), repoProject: projectsOfRepo(registry, rp.repo).join(' and ') || null });
      found.repos.sort(repoOrder);
    }
    return { owner, ...found };
  }));
}

/** Role `comments`: copies pull requests and issues of the repositories into derived/github/. `ctx` is what `syncGithubTimeline` takes (root, repos, sinceDays, dryRun, log). */
export async function sync(ctx) {
  return syncGithubTimeline(ctx);
}
