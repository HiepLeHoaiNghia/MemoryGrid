// plan: plans/261124-source-adapters/plan.md (Phase 2, approved: APPROVE: build 261124-source-adapters; first version: plans/261122-backlog-ticket-index Phase 9)
// ADR: docs/decisions/2026-11-24-source-adapters.md (section 5)
// living-docs-exempt — mg-cli host lib (reads projects/00-project-registry.md), not a docs/features doc.
//
// Which vault project does a scope of a source (a Backlog project key, a GitHub repository, a Linear team, ...) belong to? The answer lives in ONE
// file, projects/00-project-registry.md (the registry that already routes agents to a project folder): the field `sources` of a project entry, for
// example { "backlog": ["PROJ"], "github": ["AcmeHQ/billing-api"] }. The names of the sources and what a valid scope looks like come from the
// table in sources.mjs. This module only reads the registry. It never guesses: a scope the registry does not name resolves to nothing, and the
// caller says "unknown", so a fact is never filed under the wrong project. plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 34, T102): neutral example names
// A scope of a source whose row says `exclusive` belongs to ONE project (a Backlog key); otherwise it may serve SEVERAL (one backend shared by two products).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { SOURCES } from './sources.mjs';
import { INSTALL_ROOT, isMemoryGridRepo, noVaultError } from './target-root.mjs'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 42, T118; Phase 46, T129): a host module may import a portable one, not the other way round
import { readVaultConfig, writableVault } from '../../memory-core/vault-config.mjs';

export const REGISTRY_FILE = path.join('projects', '00-project-registry.md');
const BLOCK_RE = /```json\s*\n([\s\S]*?)\n```/g;
const OLD_FIELDS = ['backlog_keys', 'github_repos', 'backlog_key'];
const EMPTY = (error) => ({ ok: false, error, table: SOURCES, projects: [], scopes: new Map() });

const asList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
const sourcesOf = (row) => Object.fromEntries(Object.entries(row?.sources && typeof row.sources === 'object' ? row.sources : {}).map(([name, list]) => [name, asList(list)]));

/**
 * Reads the registry. A missing file, a missing block, broken JSON or an entry that still uses the old fields gives `{ ok: false, error }`, never a throw.
 * `sources` is the table the scopes are folded and checked against (the real one unless a test passes another).
 */
export function loadRegistry(root, { sources = SOURCES } = {}) {
  const file = path.join(root, REGISTRY_FILE);
  if (!existsSync(file)) return { ...EMPTY(`no project registry at ${REGISTRY_FILE}`), missing: true }; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 35, T104): a missing file is not a broken one
  return parseRegistry(readFileSync(file, 'utf8'), { sources });
}

// Where the person's data lives for `mg source`: the project registry (`projects/00-project-registry.md`, read by scopes|map|discover) and the history files `sync-folder` writes under `derived/`. The install
// folder when it already holds a registry: the MemoryGrid repository, which is its own vault, and the private app, are unchanged. Otherwise the first vault the person declared read-write: in the engine app
// the install folder is INSIDE the signed app (Contents/Resources/engine), where a file written at run time breaks the signature and is lost on the next update. `strict` is for a command that WRITES: a bad
// vaults file throws, and so does having no vault at all (writing into the install folder then would be writing into the signed app). Without `strict` (a command that only reads) both fall back to the install
// folder, so it keeps working. The test seam `MG_INSTALL_ROOT_OVERRIDE` is honoured first, like vaultRoot. (plan-exempt — plans/ms-261204-engine-app/plan.md, Phase 45, T125: was registryRoot)
export function dataRoot(env = process.env, { installRoot = INSTALL_ROOT, strict = false } = {}) {
  if (env.MG_INSTALL_ROOT_OVERRIDE) return env.MG_INSTALL_ROOT_OVERRIDE;
  if (isMemoryGridRepo(installRoot)) return installRoot;
  try {
    const config = readVaultConfig({ env });
    if (config) return writableVault(config).path;
    if (strict) throw noVaultError(); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 46, T129): one message for every command that writes
    return installRoot;
  } catch (err) {
    if (strict) throw err;
    return installRoot;
  }
}

/** The same, from the TEXT of the registry: lets a change be checked before it is written to the file (plan-exempt — plans/261124-source-adapters/plan.md, layered review fix). */
export function parseRegistry(text, { sources = SOURCES } = {}) {
  const blocks = [...text.matchAll(BLOCK_RE)].map((m) => m[1]);
  if (!blocks.length) return EMPTY(`no JSON block in the project registry ${REGISTRY_FILE}`);
  const projects = [];
  for (const text of blocks) {
    let rows;
    try {
      rows = JSON.parse(text);
    } catch (err) {
      return EMPTY(`the project registry has a JSON block that does not parse: ${err.message}`);
    }
    for (const r of Array.isArray(rows) ? rows : []) {
      const old = OLD_FIELDS.filter((f) => f in (r ?? {}));
      if (old.length) {
        return EMPTY(`project ${r.project_id ?? r.name ?? r.backlog_key} in ${REGISTRY_FILE} still uses ${old.join(', ')}: replace them with "sources", for example "sources": { "backlog": ["PROJ"], "github": ["owner/repo"] }`);
      }
      if (typeof r?.project_id === 'string') projects.push({ project: r.project_id, folder: r.folder ?? null, sources: sourcesOf(r) });
    }
  }
  const scopes = new Map(Object.keys(sources).map((name) => [name, new Map()]));
  for (const p of projects) {
    for (const [name, list] of Object.entries(p.sources)) {
      const bySource = scopes.get(name);
      if (!bySource) continue;
      for (const scope of list) {
        const key = sources[name].fold(scope);
        bySource.set(key, [...(bySource.get(key) ?? []), p]);
      }
    }
  }
  return { ok: true, error: null, table: sources, projects, scopes };
}

/** The scopes of one source, folded, each with the projects that list it. An unknown source gives an empty map. */
export const scopesOf = (reg, name) => reg.scopes.get(name) ?? new Map();

/** The project entries that list `scope` for source `name` (the scope is folded the way the source compares it). */
export function entriesOfScope(reg, name, scope) {
  const row = Object.hasOwn(reg.table, name) ? reg.table[name] : null;
  return row ? scopesOf(reg, name).get(row.fold(String(scope))) ?? [] : [];
}

/** The names of the projects that list `scope` for source `name`; an empty list when none does. */
export const projectsOfScope = (reg, name, scope) => entriesOfScope(reg, name, scope).map((p) => p.project);

/**
 * The project of a stored item (`{ key, repo? }`) of source `name`, or null. A source whose scopes are exclusive has one owner; for another, the
 * project is known only when exactly one project lists the scope, because a scope shared by two projects does not decide the project of one item.
 */
export function projectOfItem(reg, name, item) {
  const row = reg?.ok && Object.hasOwn(reg.table, name) ? reg.table[name] : null; // plan-exempt — plans/261124-source-adapters/plan.md: "constructor" is no source
  const scope = row?.scopeOf(item);
  if (!scope) return null;
  const owners = projectsOfScope(reg, name, scope);
  return (row.exclusive ? owners[0] : owners.length === 1 ? owners[0] : null) ?? null;
}

/** Problems in the registry itself: a source the table does not know, a scope that is not shaped like one, an exclusive scope claimed by two projects. */
export function checkRegistry(reg) {
  if (!reg.ok) return [reg.error];
  const problems = [];
  const known = Object.keys(reg.table).join(', ');
  const claimed = new Map();
  for (const p of reg.projects) {
    for (const [name, list] of Object.entries(p.sources)) {
      const row = Object.hasOwn(reg.table, name) ? reg.table[name] : undefined; // plan-exempt — plans/261124-source-adapters/plan.md: "constructor" is no source
      if (!row) {
        problems.push(`source "${name}" in project ${p.project} is not a known source (known: ${known})`);
        continue;
      }
      for (const scope of list) {
        if (!row.scopeShape.test(scope)) {
          problems.push(`"${scope}" in project ${p.project} is not a ${row.scopeNoun} (example: ${row.scopeExample})`);
          continue;
        }
        if (!row.exclusive) continue;
        const id = `${name}\u0000${scope}`;
        if (claimed.has(id) && claimed.get(id) !== p.project) problems.push(`${row.scopeNoun} ${scope} is claimed by two projects: ${claimed.get(id)} and ${p.project}`);
        else claimed.set(id, p.project);
      }
    }
  }
  return problems;
}

/* The next three answer one question of `mg trace`: a ticket of a tracker, a pull request of a code host. They name Backlog and GitHub on
   purpose and move into the two sources with the `tracker` and `links` roles (plan 261124-source-adapters, Phase 3b). */

/** `PROJ-2121` -> `{ project, backlogKey, folder }`, or null when the registry does not name that key prefix. */
export function projectOfBacklogKey(reg, ticketKey) {
  const prefix = reg.table.backlog?.scopeOf({ key: ticketKey });
  const p = prefix ? entriesOfScope(reg, 'backlog', prefix)[0] : null;
  return p ? { project: p.project, backlogKey: prefix, folder: p.folder } : null;
}

/** `Owner/repo` (any case) -> the names of every project that lists it; an empty list when none does. */
export const projectsOfRepo = (reg, repo) => projectsOfScope(reg, 'github', repo);

const VERDICTS = { same: 'yes', other: 'other-project', none: 'unregistered', noTicket: 'unknown-ticket-project' };

/** Does a pull request in `repo` belong to the project of `ticketKey`? yes | other-project | unregistered | unknown-ticket-project. */
export function repoBelongsToTicket(reg, ticketKey, repo) {
  const ticket = projectOfBacklogKey(reg, ticketKey);
  if (!ticket) return VERDICTS.noTicket;
  const owners = projectsOfRepo(reg, repo);
  if (!owners.length) return VERDICTS.none;
  return owners.includes(ticket.project) ? VERDICTS.same : VERDICTS.other;
}
