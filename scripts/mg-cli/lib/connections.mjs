// plan: plans/261124-source-adapters/plan.md (Phase 3b, approved: APPROVE: build 261124-source-adapters)
// ADR: docs/decisions/2026-11-24-source-adapters.md (sections 4, 6 and 7)
// living-docs-exempt — mg-cli host lib (reads and writes a per-user connections file), not a docs/features doc.
//
// CONNECTIONS: which instances of the sources of the table this person has connected, and which are on. One YAML file in the user's own config folder
// (`~/.config/memorygrid/connections.yaml`, or MG_CONNECTIONS_FILE), the same pattern as vaults.yaml. It is NOT the MCP server registry: there `status`
// registers or removes a server in every agent's configuration, here `enabled` only says whether MG reads that source.
//
//   connections:
//     - name: drive-comments          a short name of your own
//       source: folder                a row of lib/sources.mjs
//       enabled: true                 switched on only after every step of its check passed
//       credential_env: LINEAR_API_KEY   the NAME of a variable in your environment: the file never holds a key
//       settings: { path: ~/exports/drive, scope: drive-comments }   what the source row declares; a value that looks like a credential is refused
//       last_check: { at: 2026-11-25T09:00:00Z, ok: true }
//
// No file at all means no restriction: every source is read as before. With a file, only a source with an enabled connection is read, and a source that
// holds data but is off is named ("not enabled"), never reported as having no results.
import os from 'node:os';
import path from 'node:path';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import YAML from 'yaml';
import { scanText } from '../../policy-checks/lib/secret-scan.mjs';
import { SOURCES, loadAdapter } from './sources.mjs';
import { atomicWrite } from './line-format.mjs';

const NAME_RE = /^[a-z0-9][a-z0-9._-]*$/;
const ENV_RE = /^[A-Z][A-Z0-9_]*$/;
// plan-exempt — plans/261124-source-adapters/plan.md: layered review fix. The key of a connection is handed to a child process under the NAME of its variable, so a name that
// a program reads for its own behaviour (PATH, NODE_OPTIONS with --import, LD_PRELOAD, BASH_ENV, MG_INSTALL_ROOT_OVERRIDE...) would turn "paste a key" into "run code".
const UNSAFE_CREDENTIAL_NAMES = new Set(['PATH', 'HOME', 'SHELL', 'IFS', 'ENV', 'BASH_ENV', 'PS4', 'PROMPT_COMMAND', 'CDPATH', 'TMPDIR', 'USER', 'LOGNAME', 'PWD', 'OLDPWD', 'LANG', 'TERM', 'EDITOR', 'VISUAL', 'PAGER', 'BROWSER', 'GODEBUG', 'GOFLAGS', 'GOROOT', 'GOPATH', 'GOPROXY']);
const UNSAFE_CREDENTIAL_PREFIXES = ['NODE_', 'NPM_', 'PNPM_', 'YARN_', 'BUN_', 'DYLD_', 'LD_', 'PYTHON', 'RUBY', 'PERL', 'JAVA', 'GIT_', 'SSH_', 'XDG_', 'LC_', 'MG_', 'POLICY_', 'MEMORYGRID_', 'OMP_', 'CLAUDE_', 'CODEX_', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'OPENSSL_', 'SSL_', 'CURL_', 'REQUESTS_', 'CARGO_', 'RUST'];
export const changesHowProgramsRun = (name) => UNSAFE_CREDENTIAL_NAMES.has(name) || UNSAFE_CREDENTIAL_PREFIXES.some((p) => name.startsWith(p));
const HEADER = '# MemoryGrid connections: which sources are connected and on. A key is never written here, only the name of a variable (credential_env).\n';

export const connectionsFile = (env = process.env) => env.MG_CONNECTIONS_FILE || path.join(os.homedir(), '.config', 'memorygrid', 'connections.yaml');

/** What is wrong with one connection, as sentences. An empty list means it is usable. */
function problemsOf(c, sources) {
  const out = [];
  if (!NAME_RE.test(String(c.name ?? ''))) out.push(`name "${c.name}" is not usable (lower-case letters, digits, dot, dash or underscore, for example drive-comments)`);
  const row = Object.hasOwn(sources, c.source) ? sources[c.source] : null;
  if (!row) return [...out, `source "${c.source}" is not known (known: ${Object.keys(sources).join(', ')})`];
  const declared = row.settings ?? [];
  const given = c.settings && typeof c.settings === 'object' ? c.settings : {};
  for (const d of declared) if (d.required && !given[d.key]) out.push(`setting "${d.key}" is required for source ${c.source} (example: ${d.example})`);
  for (const [key, value] of Object.entries(given)) {
    if (!declared.some((d) => d.key === key)) out.push(`setting "${key}" is not used by source ${c.source} (known: ${declared.map((d) => d.key).join(', ')})`);
    else if (typeof value === 'string' && scanText(value).findings.length) out.push(`setting "${key}" looks like a credential: give the name of a variable with credentialEnv, never the value`);
  }
  // plan-exempt — plans/261124-source-adapters/plan.md: layered review round 2: a scope named in the settings has the shape the source declares (it becomes a folder name under derived/).
  for (const s of row.scopesOfConnection?.(given) ?? []) {
    if (row.scopeShape && !row.scopeShape.test(String(s))) out.push(`scope "${s}" is not a valid ${row.scopeNoun ?? 'scope'} for source ${c.source} (example: ${row.scopeExample ?? '?'})`);
  }
  if (c.credential_env != null && !ENV_RE.test(String(c.credential_env))) out.push(`credential variable "${c.credential_env}" is not a variable name (example: LINEAR_API_KEY)`);
  else if (c.credential_env != null && changesHowProgramsRun(String(c.credential_env))) out.push(`credential variable "${c.credential_env}" changes how a program runs (a variable of the system, of Node, of the dynamic loader or of MG itself): use a name of your own, for example LINEAR_API_KEY`);
  return out;
}

const normalise = (raw) => ({ name: raw?.name, source: raw?.source, enabled: raw?.enabled === true, credential_env: raw?.credential_env ?? null, settings: raw?.settings ?? {}, last_check: raw?.last_check ?? null });

/** Reads the file. A missing file is `{ exists: false }`, not an error. An entry with a problem is returned and the problem is named; it is never counted as enabled. */
export function readConnections(file, { sources = SOURCES } = {}) {
  if (!existsSync(file)) return { exists: false, connections: [], problems: [] };
  const parsed = YAML.parse(readFileSync(file, 'utf8')) ?? {};
  const connections = (Array.isArray(parsed.connections) ? parsed.connections : []).map(normalise);
  const problems = [];
  const seen = new Set();
  for (const c of connections) {
    const own = problemsOf(c, sources);
    if (seen.has(c.name)) own.push('the name is used twice');
    seen.add(c.name);
    c.valid = own.length === 0;
    problems.push(...own.map((p) => `connection "${c.name}": ${p}`));
  }
  return { exists: true, connections, problems };
}

function writeConnections(file, connections) {
  const body = connections.map(({ valid, ...c }) => ({ name: c.name, source: c.source, enabled: c.enabled, ...(c.credential_env ? { credential_env: c.credential_env } : {}), settings: c.settings, ...(c.last_check ? { last_check: c.last_check } : {}) }));
  atomicWrite(file, `${HEADER}${YAML.stringify({ connections: body })}`);
}

/** Adds a connection, off. Refused, with every reason named, when it is not usable or its name is taken. */
export function addConnection(file, { name, source, settings = {}, credentialEnv = null }, { sources = SOURCES } = {}) {
  const fresh = normalise({ name, source, settings, credential_env: credentialEnv });
  const existing = readConnections(file, { sources }).connections;
  const problems = problemsOf(fresh, sources);
  if (existing.some((c) => c.name === name)) problems.push(`connection "${name}" already exists`);
  if (problems.length) throw new Error(problems.join('; '));
  writeConnections(file, [...existing, fresh]);
  return fresh;
}

function find(file, name, sources) {
  const all = readConnections(file, { sources }).connections;
  const conn = all.find((c) => c.name === name);
  if (!conn) throw new Error(`no connection named "${name}" in ${file}`);
  return { all, conn };
}

/** The named steps of a check: the credential variable (when one is named), then the steps of the source's own adapter. Never prints a value. */
export async function checkConnection(conn, ctx = {}, { sources = SOURCES, env = process.env } = {}) {
  const steps = [];
  if (conn.credential_env) {
    const set = Boolean(env[conn.credential_env]);
    steps.push({ step: `the variable ${conn.credential_env} is set`, ok: set, fix: set ? undefined : `set ${conn.credential_env} in your environment; MG never stores its value` });
  }
  const adapter = await loadAdapter(sources[conn.source]);
  if (!adapter?.check) return [...steps, { step: `this build has an adapter for source "${conn.source}"`, ok: false, fix: 'this build of MG does not include it' }];
  try {
    steps.push(...(await adapter.check(conn, ctx)));
  } catch (err) {
    steps.push({ step: 'the check ran', ok: false, fix: String(err.message).slice(0, 200) });
  }
  return steps;
}

const stamp = (now) => now.toISOString().replace(/\.\d{3}Z$/, 'Z');

/**
 * Changes ONE connection of the file as it is NOW: the file is read again here, after any slow work, so a connection that was added or changed while a
 * check was running is kept (a check can take seconds; reading before it and writing after it lost such changes).
 */
function updateConnection(file, name, sources, change) {
  const { all, conn } = find(file, name, sources);
  change(conn);
  writeConnections(file, all);
  return conn;
}

/** Runs a check and records its result (`last_check`), nothing else: a connection is switched on only by `enableConnection`. */
export async function recordCheck(file, name, ctx = {}, { sources = SOURCES, now = new Date(), env = process.env } = {}) {
  const { conn } = find(file, name, sources);
  const steps = await checkConnection(conn, ctx, { sources, env });
  const ok = steps.every((s) => s.ok);
  const connection = updateConnection(file, name, sources, (c) => {
    c.last_check = { at: stamp(now), ok };
  });
  return { ok, steps, connection };
}

/** Runs the check and switches the connection on only if every step passed. A failed check changes nothing but the record of the check. */
export async function enableConnection(file, name, ctx = {}, { sources = SOURCES, now = new Date(), env = process.env } = {}) {
  const { conn } = find(file, name, sources);
  const steps = await checkConnection(conn, ctx, { sources, env });
  const ok = steps.every((s) => s.ok);
  const connection = updateConnection(file, name, sources, (c) => {
    c.last_check = { at: stamp(now), ok };
    if (ok) c.enabled = true;
  });
  return { ok, steps, connection };
}

export function disableConnection(file, name, { sources = SOURCES } = {}) {
  return updateConnection(file, name, sources, (c) => {
    c.enabled = false;
  });
}

/** The sources that have an enabled, usable connection; null when there is no file (no restriction). */
export function enabledSources(file, { sources = SOURCES } = {}) {
  const read = readConnections(file, { sources });
  return read.exists ? new Set(read.connections.filter((c) => c.valid && c.enabled).map((c) => c.source)) : null;
}

/** The sources whose folder under derived/ holds data but that have no enabled connection, so a reader can say "not enabled". */
export function sourcesNotEnabled(root, enabled, { sources = SOURCES } = {}) {
  if (!enabled) return [];
  return Object.entries(sources)
    .filter(([name, row]) => !enabled.has(name) && existsSync(path.join(root, 'derived', row.dir)) && readdirSync(path.join(root, 'derived', row.dir)).some((f) => !f.startsWith('_')))
    .map(([name]) => name);
}
