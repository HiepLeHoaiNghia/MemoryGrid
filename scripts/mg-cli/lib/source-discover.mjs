// plan: plans/ms-261204-engine-app/plan.md (Phase 30, threshold T84)
// living-docs-exempt — mg-cli host lib (reads GitHub through `gh` and Backlog through the MCP server; writes nothing), not a docs/features doc.
//
// DISCOVER: the codes an account can see (the repositories of an owner, the Backlog projects) that the project registry does not list yet. It only reads: a code goes under a project through
// `mg source map`, by the person's choice. `gh` holds the GitHub login and the Backlog MCP server holds its own, so no key is handled here.
import { listScopes } from './scope-map.mjs';
import { SOURCES } from './sources.mjs';
import { createGh } from './timeline-github.mjs';
import { createMcpClient, DEFAULT_MCP_URL } from './timeline.mjs';

export const OWNER_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
export const PAGE_SIZE = 100;
export const MAX_PAGES = 10;

const NOT_FOUND = /404|Not Found/i;

/** One owner's repositories, page by page. `truncated` is true when the last page allowed was still full, so there may be more. */
async function pages(gh, base) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const batch = await gh(`${base}${base.includes('?') ? '&' : '?'}per_page=${PAGE_SIZE}&page=${page}`); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 36, T106): a base may carry its own query
    if (!Array.isArray(batch)) throw new Error(`gh api ${base} did not answer with a list`);
    all.push(...batch);
    if (batch.length < PAGE_SIZE) return { all, truncated: false };
  }
  return { all, truncated: true };
}

/** The login `gh` is signed in as, or null when it cannot be told: a failure here only means the old, public-only listing is used, and a real auth failure still shows in the call that follows. */
async function loginOf(gh) {
  try {
    const me = await gh('user');
    return typeof me?.login === 'string' && me.login !== '' ? me.login : null;
  } catch {
    return null; // not signed in, or `gh user` refused: not an error of its own
  }
}

/** The repositories of an owner. The signed-in account's own name lists what it owns, private ones included (`users/<name>/repos` shows only public ones); any other name is an
 *  organisation first, a person when GitHub says the name is not an organisation. Any other error is the answer. */
async function reposOf(gh, owner, me = null) {
  if (me && owner.toLowerCase() === me.toLowerCase()) return pages(gh, 'user/repos?affiliation=owner');
  try {
    return await pages(gh, `orgs/${owner}/repos`);
  } catch (err) {
    if (!NOT_FOUND.test(String(err?.message))) throw err;
    return pages(gh, `users/${owner}/repos`);
  }
}

const ownersOfRegistry = (rows) => [...new Set(rows.filter((r) => r.source === 'github').map((r) => r.scope.split('/')[0]))].sort((a, b) => a.localeCompare(b));

/**
 * `{ source, owners, seen, listed, truncated, candidates: [{ scope }] }`. `seen` counts what the source returned (archived ones left out), `listed` how many of them the registry has,
 * `candidates` the rest, by name. `gh` and `client` are test seams. Refused with the reason when the registry cannot be read or the source is not one that can be listed.
 */
export async function discover(root, { source, owners = [], mcpUrl } = {}, { gh, client, sources = SOURCES } = {}) {
  if (source !== 'github' && source !== 'backlog') throw new Error(`"${source}" cannot be listed (known: github, backlog)`);
  const def = sources[source];
  const scopes = listScopes(root, [], { sources });
  if (!scopes.registry.ok && !scopes.registry.missing) throw new Error(`project registry not read: ${scopes.registry.error}`); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 35, T104): no file at all means nothing is assigned yet; a broken file is still refused
  const listed = scopes.scopes.filter((s) => s.source === source && s.projects.length > 0);
  const known = new Set(listed.map((s) => def.fold(s.scope)));

  let names = [];
  let truncated = false;
  let used = [];
  if (source === 'github') {
    used = owners.length ? owners : ownersOfRegistry(listed);
    if (used.length === 0) throw new Error('no owner to list: pass --owner=<organisation or user>, the registry names no GitHub repository yet');
    for (const o of used) if (!OWNER_RE.test(o)) throw new Error(`"${o}" is not a GitHub owner name`);
    const ghFn = gh ?? createGh();
    const me = await loginOf(ghFn);
    for (const owner of used) {
      const r = await reposOf(ghFn, owner, me);
      truncated ||= r.truncated;
      names.push(...r.all.filter((x) => !x.archived && typeof x.full_name === 'string').map((x) => x.full_name));
    }
  } else {
    const c = client ?? (await createMcpClient(mcpUrl || process.env.MG_BACKLOG_MCP_URL || DEFAULT_MCP_URL));
    const list = await c.callTool('get_project_list', {});
    names = (Array.isArray(list) ? list : []).filter((p) => !p.archived && typeof p.projectKey === 'string').map((p) => p.projectKey);
  }
  const unique = [...new Map(names.map((n) => [def.fold(n), n])).values()];
  const candidates = unique.filter((n) => !known.has(def.fold(n))).sort((a, b) => a.localeCompare(b)).map((scope) => ({ scope }));
  return { source, owners: used, seen: unique.length, listed: unique.length - candidates.length, truncated, candidates, ...(scopes.registry.missing ? { registryMissing: true } : {}) };
}
