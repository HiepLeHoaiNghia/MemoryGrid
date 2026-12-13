// plan: plans/261124-source-adapters/plan.md (Phase 3b, approved: APPROVE: build 261124-source-adapters)
// living-docs-exempt — mg-cli entry point, not a docs/features doc.
//
// mg source list [--json]
// mg source add <name> --source=<backlog|github|folder|...> [--setting=<key>=<value> ...] [--credential-env=<VARIABLE>]
// mg source check <name>
// mg source enable <name>      switched on only after every step of the check passes
// mg source disable <name>
// mg source sync-folder <scope> [--path=<export folder>] [--check] [--dry-run]   read an export folder into derived/folder/<scope>/ of the vault (the MemoryGrid repository itself when run there) (plan-exempt — plans/261124-source-adapters/plan.md Phase 5; was `mg timeline sync-folder`; plans/ms-261204-engine-app/plan.md Phase 45)
// mg source known [--json]                        the sources and the settings a connection of each takes (the connections screen draws its form from this)
// mg source scopes [--json]                       every scope the registry lists or a connection names, with its projects
// mg source map <source> <scope> <project> [--remove] [--json]   put a scope under a project in projects/00-project-registry.md (one line changes)
// mg source discover --source=<github|backlog> [--owner=<owner> ...] [--mcp-url=<url>] [--json]   the codes the account sees that the registry does not list (reads only; plans/ms-261204-engine-app Phase 30)
// add, check, enable and disable also take --json: one JSON object on stdout; a refusal is an error message on stderr and exit 1
//
// The connections of this person: which sources are connected and on (lib/connections.mjs). The file is `~/.config/memorygrid/connections.yaml`, or MG_CONNECTIONS_FILE.
// It holds the NAME of a credential variable, never a key. Subcommands are looked up in COMMANDS (a repo rule: no chains of if/else on a name).
import { parseArgs } from 'node:util';
import { SOURCES, callRole } from '../lib/sources.mjs';
import { connectionsFile, readConnections, addConnection, recordCheck, enableConnection, disableConnection } from '../lib/connections.mjs';
import { checkFolder, expandHome } from '../lib/source-folder.mjs';
import { listScopes, mapScope } from '../lib/scope-map.mjs';
import { dataRoot } from '../lib/project-registry.mjs'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 42, T118; Phase 45, T125): dataRoot is a host function, so it lives with the registry
import { discover } from '../lib/source-discover.mjs';

const OPTIONS = { source: { type: 'string' }, setting: { type: 'string', multiple: true }, 'credential-env': { type: 'string' }, json: { type: 'boolean' }, path: { type: 'string' }, check: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, remove: { type: 'boolean' }, 'new-project': { type: 'boolean' }, owner: { type: 'string', multiple: true }, 'mcp-url': { type: 'string' } };
const pad = (s, n) => String(s).padEnd(n);

function settingsOf(pairs = []) {
  const out = {};
  for (const pair of pairs) {
    const i = pair.indexOf('=');
    if (i < 1) throw new Error(`--setting must be key=value, got "${pair}"`);
    out[pair.slice(0, i)] = pair.slice(i + 1);
  }
  return out;
}

const printSteps = (steps) => {
  for (const s of steps) console.log(`${s.ok ? '✓' : '✗'} ${s.step}${s.ok || !s.fix ? '' : `\n    ${s.fix}`}`);
};

function usable(name) {
  const read = readConnections(connectionsFile());
  const conn = read.connections.find((c) => c.name === name);
  if (!conn) throw new Error(`no connection named "${name}" in ${connectionsFile()}`);
  if (!conn.valid) throw new Error(read.problems.filter((p) => p.startsWith(`connection "${name}"`)).join('; '));
  return conn;
}

const list = (_, values) => {
  const file = connectionsFile();
  const read = readConnections(file);
  if (values.json) return console.log(JSON.stringify(read, null, 2));
  console.log(`known sources: ${Object.entries(SOURCES).map(([n, r]) => `${n} (${r.settings.map((s) => `${s.key}${s.required ? '*' : ''}`).join(', ')})`).join('; ')}`);
  if (!read.exists) return console.log(`no connections file yet (${file}): every source is read as before. Add one: mg source add <name> --source=folder --setting=path=<folder> --setting=scope=<name>`);
  console.log(`${pad('name', 18)}${pad('source', 10)}${pad('state', 7)}last check`);
  for (const c of read.connections) {
    const last = c.last_check ? `${c.last_check.ok ? 'passed' : 'FAILED'} ${c.last_check.at}` : 'never';
    const key = c.credential_env ? `  [key: ${c.credential_env} ${process.env[c.credential_env] ? 'set' : 'NOT SET'}]` : '';
    console.log(`${pad(c.name, 18)}${pad(c.source, 10)}${pad(c.enabled ? 'on' : 'off', 7)}${last}${key}${c.valid ? '' : '  [PROBLEM]'}`);
  }
  for (const p of read.problems) console.log(`  problem: ${p}`);
};

const add = (rest, values) => {
  const [name] = rest;
  if (!name || !values.source) throw new Error('usage: mg source add <name> --source=<source> [--setting=key=value ...] [--credential-env=VARIABLE]');
  addConnection(connectionsFile(), { name, source: values.source, settings: settingsOf(values.setting), credentialEnv: values['credential-env'] ?? null });
  if (values.json) return console.log(JSON.stringify({ ok: true, name }));
  console.log(`added ${name} (off). Next: mg source check ${name}, then mg source enable ${name}`);
};

const check = async ([name], values) => {
  if (!name) throw new Error('usage: mg source check <name>');
  usable(name);
  const { steps, ok } = await recordCheck(connectionsFile(), name); // plan-exempt — plans/261124-source-adapters/plan.md: a check records its result (last_check)
  if (!ok) process.exitCode = 1;
  if (values.json) return console.log(JSON.stringify({ ok, name, steps }));
  printSteps(steps);
};

const enable = async ([name], values) => {
  if (!name) throw new Error('usage: mg source enable <name>');
  usable(name);
  const r = await enableConnection(connectionsFile(), name);
  if (!r.ok) process.exitCode = 1;
  if (values.json) return console.log(JSON.stringify({ ok: r.ok, name, steps: r.steps }));
  printSteps(r.steps);
  if (r.ok) console.log(`${name} is on`);
  else console.log(`${name} stays off: ${r.steps.filter((s) => !s.ok).length} step(s) failed`);
};

const disable = ([name], values) => {
  if (!name) throw new Error('usage: mg source disable <name>');
  disableConnection(connectionsFile(), name);
  if (values.json) return console.log(JSON.stringify({ ok: true, name }));
  console.log(`${name} is off`);
};

/** The `folder` connection whose scope is `scope`; refused with the way to add one when there is none. */
function folderConnection(scope) {
  const conn = readConnections(connectionsFile()).connections.find((c) => c.valid && c.source === 'folder' && c.settings.scope === scope);
  if (!conn) throw new Error(`no folder connection with scope "${scope}": pass --path=<export folder>, or mg source add <name> --source=folder --setting=path=<folder> --setting=scope=${scope}`);
  return conn;
}

/** Reads an export folder (Google Drive, GitHub or Linear comments as .json, or .md lines) into derived/folder/<scope>/. Moved here from `mg timeline` so the engine ships it. */
const syncFolderCommand = async (rest, values) => {
  const [scope] = rest;
  if (!scope) throw new Error('usage: mg source sync-folder <scope> [--path=<export folder>] [--check] [--dry-run]   (scope: a short name such as drive-comments; without --path the folder of the connection of that scope is used)');
  const conn = values.path ? null : folderConnection(scope);
  // A sync through a connection needs it on; a check does not.
  if (conn && !values.check && !conn.enabled) throw new Error(`the connection "${conn.name}" is not enabled: run mg source enable ${conn.name}`);
  const dir = values.path ?? expandHome(conn.settings.path);
  if (values.check) {
    const steps = checkFolder(dir);
    printSteps(steps);
    if (steps.some((s) => !s.ok)) process.exitCode = 1;
    return;
  }
  const dry = Boolean(values['dry-run']);
  const r = await callRole('folder', 'comments', { root: dataRoot(process.env, { strict: true }), scope, dir, dryRun: dry }); // plan-exempt — plans/261124-source-adapters/plan.md: found in the table, not named by import; plans/ms-261204-engine-app/plan.md Phase 45: the root is the vault, never the signed app
  console.log(`${dry ? 'dry run: ' : ''}${scope}: ${r.documents} document(s) read from ${r.files} file(s), ${r.comments} new line(s); ${r.written} file(s) ${dry ? 'would be ' : ''}written, ${r.unchanged} unchanged`);
  const left = Object.entries(r.skipped).filter(([, n]) => n);
  if (left.length) console.log(`  left out, counted: ${left.map(([why, n]) => `${why}×${n}`).join(', ')}`);
  for (const p of r.problems.slice(0, 5)) console.log(`  ${p}`);
};

/** What the connections screen needs to draw a form: every source with its roles and the settings a connection of it takes. */
const known = (_, values) => {
  const sources = Object.entries(SOURCES).map(([name, r]) => ({ name, label: r.label, roles: r.roles, exclusive: r.exclusive === true, scopeNoun: r.scopeNoun, scopeExample: r.scopeExample, settings: r.settings }));
  if (values.json) return console.log(JSON.stringify({ sources }, null, 2));
  for (const s of sources) console.log(`${pad(s.name, 10)}${s.roles.join(', ')}   settings: ${s.settings.map((x) => `${x.key}${x.required ? '*' : ''}`).join(', ') || 'none'}`);
};

/** Every scope the registry lists or a connection names, with its projects. */
const scopes = (_, values) => {
  const read = readConnections(connectionsFile());
  const out = listScopes(dataRoot(), read.connections);
  if (values.json) return console.log(JSON.stringify(out, null, 2));
  if (!out.registry.ok) console.log(`project registry not read: ${out.registry.error}`);
  for (const s of out.scopes) console.log(`${pad(s.source, 10)}${pad(s.scope, 28)}${s.projects.length ? s.projects.join(', ') : '(no project)'}${s.connections.length ? `   [connection: ${s.connections.join(', ')}]` : ''}`);
};

/** Puts a scope under a project in projects/00-project-registry.md (one line changes), or takes it out with --remove. `--new-project` creates the registry, or the project entry, when it is not there yet. */
const map = ([source, scope, project], values) => {
  if (!source || !scope || !project) throw new Error('usage: mg source map <source> <scope> <project> [--new-project] [--remove] [--json]');
  const action = values.remove ? 'unassign' : 'assign';
  const r = mapScope(dataRoot(process.env, { strict: true }), { source, scope, project, action, create: values['new-project'] === true });
  const answer = { ok: true, changed: r.changed, source, scope, project, assigned: r.assigned, ...(r.created ? { created: true } : {}), ...(r.projectAdded ? { projectAdded: true } : {}) };
  if (values.json) return console.log(JSON.stringify(answer));
  console.log(r.changed ? `${scope} (${source}) ${values.remove ? 'taken out of' : 'put under'} ${project}${r.created ? ' (the project registry was created)' : r.projectAdded ? ' (a new project of the registry)' : ''}` : `${scope} (${source}) ${values.remove ? 'was not under' : 'is already under'} ${project}: nothing changed`);
};

/** The codes a source shows that the registry lacks. Reads only; a code is put under a project with `map`. */
const discoverCommand = async (_, values) => {
  if (!values.source) throw new Error('usage: mg source discover --source=<github|backlog> [--owner=<owner> ...] [--mcp-url=<url>] [--json]');
  const r = await discover(dataRoot(), { source: values.source, owners: values.owner ?? [], mcpUrl: values['mcp-url'] });
  if (values.json) return console.log(JSON.stringify(r));
  console.log(`${r.source}${r.owners.length ? ` (${r.owners.join(', ')})` : ''}: ${r.seen} seen, ${r.listed} already in the registry, ${r.candidates.length} not${r.truncated ? '; only the first 1000 repositories of an owner were read' : ''}`);
  for (const c of r.candidates) console.log(`  ${c.scope}`);
};

const COMMANDS = { list, add, check, enable, disable, known, scopes, map, discover: discoverCommand, 'sync-folder': syncFolderCommand };

export async function runSourceCommand(sub, rest) {
  // plan-exempt — plans/261124-source-adapters/plan.md: layered review fix, the name is looked up in the table itself (`mg source constructor` is not a command).
  const run = Object.hasOwn(COMMANDS, sub) ? COMMANDS[sub] : null;
  if (!run) throw new Error(`unknown "mg source" subcommand: ${sub} (known: ${Object.keys(COMMANDS).join(', ')})`);
  const { positionals, values } = parseArgs({ args: rest, allowPositionals: true, options: OPTIONS });
  return run(positionals, values);
}
