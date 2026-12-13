// plan: plans/261124-source-adapters/plan.md (Phase 2, approved: APPROVE: build 261124-source-adapters)
// ADR: docs/decisions/2026-11-24-source-adapters.md (sections 1 to 3)
// living-docs-exempt — mg-cli host lib (a table of the sources the tools read), not a docs/features doc.
//
// THE table of sources. A source is one row. Everything that reads comment lines, the project registry or a ticket key asks this table
// what a source is called, where its files live, what its keys look like and who may own a scope; nothing else names Backlog or GitHub.
// Adding a source is a row here, a folder of history files under derived/<dir>/ in the common line format, and the same four checks in the tests.
//
// Fields of a row:
//   roles       what the source can answer: comments (history lines), tracker (live state of one item), links (code changes naming a key), docs
//   dir         folder under derived/ that holds its history files
//   label       the words sent with a comment line to the ranker
//   exclusive   may one scope belong to ONE project only? (a Backlog project key: yes; a repository may serve several projects: no)
//   scopeNoun   how a scope is named in a problem report; scopeShape and scopeExample say what a valid scope looks like
//   fold        the form a scope is compared in (GitHub repository names ignore case)
//   scopeOf     the scope of a stored item: the Backlog project key of a ticket, the repository of a pull request
//   parseRef    a ticket key typed by a person, as a reference to the stored item, or null when it is not this source's shape
//   fileOf      the history file of such a reference
//   refExample  the shape a person is told to type
//   adapter     the module that checks a connection of this source (`check(connection, context)` returns named steps), loaded only when needed
//   settings    the settings a connection of this source takes: `{ key, required, example }`; a setting is never a credential
//   scopesOfConnection  the scopes a connection names in its own settings (a folder's scope, a list of repositories); the connections screen shows them next to the project table (plan-exempt — plans/261124-source-adapters/plan.md Phase 5b)
import path from 'node:path';

const BACKLOG_KEY = /^([A-Z][A-Z0-9_]*)-(\d+)$/;
const GH_KEY = /^gh:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d+)$/;
const FOLDER_KEY = /^folder:([a-z0-9][a-z0-9._-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const unsafe = (part) => part === '.' || part === '..';

export const SOURCES = {
  backlog: {
    roles: ['tracker', 'docs', 'comments'],
    dir: 'backlog',
    label: 'Ticket',
    exclusive: true,
    scopeNoun: 'Backlog key',
    scopeShape: /^[A-Z][A-Z0-9_]*$/,
    scopeExample: 'PROJ', // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 34, T102): neutral example name
    fold: (scope) => scope,
    scopeOf: (item) => BACKLOG_KEY.exec(item.key)?.[1] ?? null,
    parseRef(input) {
      const m = BACKLOG_KEY.exec(input);
      return m ? { source: 'backlog', key: input, project: m[1], number: Number(m[2]), id: `backlog/${m[1]}/${input}` } : null;
    },
    fileOf: (root, ref) => path.join(root, 'derived', 'backlog', ref.project, `${ref.key}.md`),
    refExample: 'PROJ-123',
    adapter: './source-backlog.mjs',
    settings: [{ key: 'mcp_url', required: false, example: 'http://127.0.0.1:3333/mcp' }],
    scopesOfConnection: () => [],
  },
  github: {
    roles: ['links', 'comments'],
    dir: 'github',
    label: 'Pull request or issue',
    exclusive: false,
    scopeNoun: 'GitHub repository',
    scopeShape: /^(?!\.{1,2}\/)[A-Za-z0-9_.-]+\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/, // plan-exempt — plans/261124-source-adapters/plan.md: no `.` or `..` segment, so a scope cannot point out of derived/github
    scopeExample: 'owner/repo',
    fold: (scope) => scope.toLowerCase(),
    scopeOf: (item) => item.repo ?? null,
    parseRef(input) {
      const m = GH_KEY.exec(input);
      if (!m || [m[1], m[2]].some(unsafe)) return null;
      return { source: 'github', key: input, repo: `${m[1]}/${m[2]}`, number: Number(m[3]), id: `github/${m[1]}/${m[2]}/${m[3]}` };
    },
    fileOf: (root, ref) => path.join(root, 'derived', 'github', ...ref.repo.split('/'), `${ref.number}.md`),
    refExample: 'gh:owner/repo#123',
    adapter: './source-github.mjs',
    settings: [{ key: 'repos', required: false, example: 'owner/repo,owner/other' }],
    scopesOfConnection: (settings) => String(settings.repos ?? '').split(',').map((r) => r.trim()).filter(Boolean),
  },
  folder: {
    roles: ['comments'],
    dir: 'folder',
    label: 'Document',
    exclusive: true,
    scopeNoun: 'export folder name',
    scopeShape: /^[a-z0-9][a-z0-9._-]*$/,
    scopeExample: 'drive-comments',
    fold: (scope) => scope,
    scopeOf: (item) => FOLDER_KEY.exec(item.key)?.[1] ?? null,
    parseRef(input) {
      const m = FOLDER_KEY.exec(input);
      return m ? { source: 'folder', key: input, scope: m[1], doc: m[2], id: `folder/${m[1]}/${m[2]}` } : null;
    },
    fileOf: (root, ref) => path.join(root, 'derived', 'folder', ref.scope, `${ref.doc}.md`),
    refExample: 'folder:scope/document',
    adapter: './source-folder.mjs',
    settings: [
      { key: 'path', required: true, example: '~/exports/drive' },
      { key: 'scope', required: true, example: 'drive-comments' },
    ],
    scopesOfConnection: (settings) => (settings.scope ? [settings.scope] : []),
  },
};

/** The folders under derived/ that hold history files, one per source, in table order. */
export const historyDirs = (root, sources = SOURCES) => Object.values(sources).map((s) => path.join(root, 'derived', s.dir));

/** Does a source of the table have this role? */
export const hasRole = (source, role) => Boolean(source?.roles?.includes(role));

// plan-exempt — plans/261124-source-adapters/plan.md: layered review, ADR sections 1 and 2 (the role functions are looked up in the table).
/** The functions a source can provide besides `check`: one per role (`comments`: sync; `tracker`: readOne; `links`: findLinks; `docs`: findDocs). */
export const ROLE_FUNCTIONS = { comments: 'sync', tracker: 'readOne', links: 'findLinks', docs: 'findDocs' };

/**
 * The adapter of a source: the module its row names (`adapter`), loaded when it is needed, or the functions of the row itself (a test row has `check` and role functions).
 * A source whose module is absent is "not in this build": the caller gets null and says so.
 */
export async function loadAdapter(row) {
  if (row?.check) return { check: row.check, ...Object.fromEntries(Object.values(ROLE_FUNCTIONS).filter((f) => typeof row[f] === 'function').map((f) => [f, row[f]])) };
  if (!row?.adapter) return null;
  try {
    return await import(new URL(row.adapter, import.meta.url).href);
  } catch (err) {
    if (err.code === 'ERR_MODULE_NOT_FOUND' && String(err.message).includes(path.basename(row.adapter))) return null;
    throw err;
  }
}

/** Names of the sources of the table that have a role, in table order; `enabled` (a Set, or null when no connections file exists) keeps only the ones whose connection is on. */
export const sourcesWithRole = (role, enabled = null, sources = SOURCES) => Object.entries(sources).filter(([name, row]) => hasRole(row, role) && (!enabled || enabled.has(name))).map(([name]) => name);

/**
 * Calls the function of a role on one source of the table: `callRole('backlog', 'tracker', ctx, key)` runs the `readOne` of the Backlog adapter.
 * A source that declares the role but whose module or function is missing is an error that names it (never an empty answer).
 */
export async function callRole(name, role, ctx, ...args) {
  const sources = ctx?.sources ?? SOURCES;
  if (!Object.hasOwn(ROLE_FUNCTIONS, role)) throw new Error(`"${role}" is not a role (known: ${Object.keys(ROLE_FUNCTIONS).join(', ')})`);
  const fn = ROLE_FUNCTIONS[role];
  const row = Object.hasOwn(sources, name) ? sources[name] : null;
  if (!row) throw new Error(`source "${name}" is not known (known: ${Object.keys(sources).join(', ')})`);
  if (!hasRole(row, role)) throw new Error(`source "${name}" does not have the role ${role}`);
  const adapter = await loadAdapter(row);
  if (!adapter) throw new Error(`source "${name}" is not in this build of MG`);
  if (typeof adapter[fn] !== 'function') throw new Error(`source "${name}" declares the role ${role} but its adapter has no ${fn}`);
  return adapter[fn](ctx, ...args);
}
