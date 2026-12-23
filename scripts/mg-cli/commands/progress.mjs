// plan-exempt — plans/261208-progress-log/plan.md (Phase 1, thresholds T162 and T163). living-docs-exempt — mg-cli entry point, documented in docs/features/memory/memory-core/feature.md.
//
// mg progress add <project> <status> "<text>" [--metric name=value]... [--root <folder>] [--json]
// mg progress show <project> [--stale-days N] [--vault <name>] [--root <folder>] [--json]
// mg progress list [--stale-days N] [--vault <name>] [--root <folder>] [--json]
// mg progress import <plan.md> --project <project> [--root <folder>] [--json]
// mg progress brief [--stale-days N] [--folder <dir>] [--root <folder>]   (plan-exempt — plans/261209-omp-progress-brief/plan.md, Phase 1, T241: --folder puts the project of that folder first)
// mg progress sync [--force] [--push] [--root <folder>] [--json]   (plan-exempt — plans/261223-public-pm-ready/plan.md, Phase 4: --push)
//
// One line per update of a long-running project in progress/<project>.md of a vault (scripts/memory-core/progress.mjs). Writing needs no worktree, no commit and no pull request.
// Where it writes: --root, MG_PROGRESS_ROOT, else the first read-write vault of vaults.yaml, else the install folder when it is a MemoryGrid repository. Where it reads: the same override, else
// every vault switched on (so a line written into one vault shows up whichever vault the person looks at).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { readVaultConfig } from '../../memory-core/vault-config.mjs';
import { addProgress, showProject, listProjects, importPlan, briefText, syncProgress, pushProgress, lookRoots, watchProject, unwatchProject, readWatch, resolveProject, projectForNewLine, watchedProjects, knownProjects, similarProject, checkProject, nudgeFor, nudgeText, conflictWarning, DEFAULT_PROJECT, DEFAULT_STALE_DAYS, STATUSES } from '../../memory-core/progress.mjs';
import { agentWriteOn } from '../../memory-core/agent-write.mjs'; // plan-exempt — plans/261210-nudge-switch/plan.md (Phase 1, T290): the switch "agents may write"
import { INSTALL_ROOT, vaultRoot } from '../lib/target-root.mjs';

const OPTIONS = { json: { type: 'boolean' }, root: { type: 'string' }, vault: { type: 'string' }, 'stale-days': { type: 'string' }, metric: { type: 'string', multiple: true }, project: { type: 'string' }, force: { type: 'boolean' }, push: { type: 'boolean' }, remove: { type: 'boolean' }, new: { type: 'boolean' }, folder: { type: 'string' } };
const parse = (rest) => parseArgs({ args: rest, allowPositionals: true, options: OPTIONS });

const staleDaysOf = (raw) => {
  if (raw === undefined) return DEFAULT_STALE_DAYS;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 3650) throw new Error(`--stale-days must be a whole number from 1 to 3650, got "${raw}"`);
  return n;
};

const writeRootOf = (values) => (values.root || process.env.MG_PROGRESS_ROOT ? path.resolve(values.root || process.env.MG_PROGRESS_ROOT) : vaultRoot());
const lookOf = (values) => lookRoots(process.env, { root: values.root, vault: values.vault, fallbackRoot: INSTALL_ROOT });
// plan-exempt — plans/261210-progress-screen/plan.md (Phase 3, T302 g): every vault of vaults.yaml, whatever its mode, for the guard against a slip in a project name; a write with --root used to compare the name only with the projects of that one vault
const everyVault = () => (readVaultConfig({ env: process.env })?.vaults ?? []).map((v) => ({ name: v.name, root: v.path }));
const say = (values, object, lines) => console.log(values.json ? JSON.stringify(object) : lines.join('\n'));

// plan-exempt — plans/261209-progress-auto/plan.md (Phase 1, T173): a watched project can have no line yet, and says how many files changed since the last line
const changedText = (r) => (r.activity?.changed > 0 ? `\n  ${r.activity.changed}${r.activity.partial ? '+' : ''} file${r.activity.changed === 1 ? '' : 's'} changed since ${r.last ? 'the last line' : 'you began watching'} (newest ${r.activity.newest}): write what they mean with mg progress add` : '');
const goneText = (r) => (r.activity_note ? `\n  ${r.activity_note}` : '');
const describeRow = (r) => (r.last
  ? `${r.project}: ${r.last.status}, last update ${r.last.at} (${r.age_days} day${r.age_days === 1 ? '' : 's'} ago)${r.stale ? `, STALE (no update for more than ${r.stale_days} days)` : ''}\n  ${r.last.text}${r.last.metrics.length ? `  [${r.last.metrics.join(' ')}]` : ''}${changedText(r)}${goneText(r)}`
  : `${r.project}: nothing recorded yet${changedText(r)}${goneText(r)}`);

const lastLines = (e) => String(e.stderr || e.message).trim().split('\n').slice(-3).join(' | ');
const tryPush = (root, opts) => {
  try {
    return pushProgress(root, opts);
  } catch (e) {
    return { pushed: false, reason: `the push was refused or failed (the lines are saved and committed): ${lastLines(e)}` };
  }
};
const pushText = (p) => (p.pushed ? `pushed ${p.commits} commit(s)` : `not pushed: ${p.reason}`);

/**
 * After a line is added: when the vault asked for it (`progress_commit: hourly`), commit progress/ if an hour has passed. A refusal of the repository's hooks is reported, the line stays.
 * plan-exempt — plans/261209-prepush-light/plan.md (Phase 1, T182): the vault is found by the folder written to, however the folder was chosen. Before, a folder chosen with MG_PROGRESS_ROOT or --root
 * (the way the owner's `notes` vault, which is `read`, is written to) never committed, whatever vaults.yaml said. A folder that no vault names still never commits.
 */
function maybeSync(root) {
  const cfg = readVaultConfig({ env: process.env });
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const target = real(root);
  const vault = cfg?.vaults.find((v) => real(v.path) === target);
  if (!vault || vault.progressCommit !== 'hourly') return null;
  let done;
  try {
    done = syncProgress(root);
  } catch (e) {
    return { committed: false, reason: `the commit was refused or failed (the line is saved): ${lastLines(e)}` };
  }
  return vault.progressPush === 'daily' ? { ...done, push: tryPush(root) } : done;
}

// plan-exempt — plans/261209-progress-route/plan.md (Phase 1, T191 and T192): `add <status> "<text>"` takes the project from the working folder; `--new` says a name that looks like another really is a different project
const noProjectMessage = (roots, cwd) => {
  const w = watchedProjects(roots); // never empty here: with nothing watched the line goes to the default project (T280 a)
  return `no project was given and ${cwd} is not inside a watched folder (watched: ${w.map((x) => `${x.project} = ${x.folder}`).join(', ')}). Give the project name, use the project "${DEFAULT_PROJECT}" for a line that belongs to no project, or run: mg progress watch <project> <folder>`;
};

const add = (rest) => {
  const { values, positionals } = parse(rest);
  const roots = lookOf(values);
  let project;
  let from;
  let status;
  let text;
  let extra = [];
  if (positionals.length === 2) {
    [status, text] = positionals;
    if (!STATUSES.includes(status)) throw new Error(`usage: mg progress add [<project>] <${STATUSES.join('|')}> "<text>" [--metric name=value]... (with two arguments the project is taken from the working folder, and "${status}" is not a status)`);
    const found = projectForNewLine(roots, process.cwd()); // plan-exempt — plans/261210-default-project/plan.md (Phase 1, T280 a and b)
    if (!found) throw new Error(noProjectMessage(roots, process.cwd()));
    project = found.project;
    from = found.from;
  } else {
    [project, status, text, ...extra] = positionals;
  }
  if (!project || !status || text === undefined || extra.length) throw new Error(`usage: mg progress add [<project>] <${STATUSES.join('|')}> "<text>" [--metric name=value]... [--new]`);
  const root = writeRootOf(values);
  const r = addProgress(root, { project, status, text, metrics: values.metric ?? [], known: knownProjects([...roots, ...everyVault(), { name: null, root }]), allowNew: Boolean(values.new) }); // plan-exempt — plans/261210-progress-screen/plan.md (Phase 3, T302 g)
  const sync = maybeSync(root);
  say(values, { ...r, root, ...(from === 'default' ? { from } : {}), ...(sync ? { sync } : {}) }, [`${r.created ? 'started' : 'added to'} ${path.join(root, r.path)}`, r.line, ...(from === 'default' ? [`no project was given and nothing is watched, so this line went to the default project "${DEFAULT_PROJECT}"`] : []), ...(sync ? [sync.committed ? `committed progress/ (${sync.files} file)` : `not committed: ${sync.reason}`] : []), ...(sync?.push ? [pushText(sync.push)] : [])]);
};

const show = (rest) => {
  const { values, positionals } = parse(rest);
  if (positionals.length !== 1) throw new Error('usage: mg progress show <project> [--stale-days N] [--vault <name>] [--root <folder>]');
  const r = showProject(lookOf(values), positionals[0], { staleDays: staleDaysOf(values['stale-days']) });
  say(values, r, [r.entries === 0 && !r.activity ? `${r.project}: ${r.message}` : r.entries === 0 ? describeRow(r) : `${describeRow(r)}\n  ${r.entries} line${r.entries === 1 ? '' : 's'}: ${Object.entries(r.by_status).map(([k, v]) => `${k} ${v}`).join(', ')}`, ...(conflictWarning([r]) ? [conflictWarning([r])] : [])]); // plan-exempt — plans/261210-progress-writers/plan.md (Phase 1, T250 c): the copies read are named
};

// plan-exempt — plans/261209-progress-route/plan.md (Phase 1, T192): which project a folder belongs to, or whether a name exists and what it looks like; reads only
const where = (rest) => {
  const { values, positionals } = parse(rest);
  const roots = lookOf(values);
  if (values.project !== undefined) {
    const name = checkProject(values.project);
    const known = knownProjects(roots);
    const exists = known.has(name);
    const shown = showProject(roots, name);
    const out = { project: name, exists, entries: shown.entries ?? 0, last: shown.last ?? null, did_you_mean: exists ? null : similarProject(name, known) };
    say(values, out, [exists ? `${name} exists (${out.entries} line${out.entries === 1 ? '' : 's'})` : out.did_you_mean ? `${name} is new and looks like ${out.did_you_mean}` : `${name} is new`]);
    return;
  }
  const from = positionals[0] ? path.resolve(positionals[0]) : process.cwd();
  const found = resolveProject(roots, from);
  const watched = found ? [] : watchedProjects(roots);
  const out = found ? { project: found.project, folder: found.folder, vault: found.vault, from } : { project: null, from, watched, ...(watched.length === 0 ? { default: DEFAULT_PROJECT } : {}) }; // plan-exempt — plans/261210-default-project/plan.md (Phase 1, T280 d)
  say(values, out, [found ? `${from} belongs to ${found.project} (${found.folder})` : `${from} does not belong to any project${watched.length ? `; watched: ${watched.map((x) => `${x.project} = ${x.folder}`).join(', ')}` : `; nothing is watched yet, so a line with no project goes to "${DEFAULT_PROJECT}"`}`]);
};

// plan-exempt — plans/261209-progress-nudge/plan.md (Phase 1, T220): says whether the folder has changes with no progress line, and the one sentence to hand an agent; reads only
const nudge = (rest) => {
  const { values, positionals } = parse(rest);
  const from = positionals[0] ? path.resolve(positionals[0]) : process.cwd();
  const n = nudgeFor(lookOf(values), from);
  // plan-exempt — plans/261210-nudge-switch/plan.md (Phase 1, T290): the sentence tells an agent to call mg_progress_add, which refuses while "agents may write" is off, so with the switch off nobody is asked; the reason is given only when a question would otherwise have been asked
  const off = Boolean(n) && !agentWriteOn();
  const out = off ? { nudge: false, reason: 'agent-write-off', project: n.project } : n ? { nudge: true, ...n, text: nudgeText(n) } : { nudge: false };
  say(values, out, [off ? `files changed in "${n.project}", but "agents may write" is off, so no agent is asked to record them (turn it on with: mg memory agent-write on)` : n ? out.text : 'nothing to record']);
};

const list = (rest) => {
  const { values } = parse(rest);
  const rows = listProjects(lookOf(values), { staleDays: staleDaysOf(values['stale-days']) });
  say(values, { projects: rows }, rows.length ? [...rows.map(describeRow), ...(conflictWarning(rows) ? [conflictWarning(rows)] : [])] : ['nothing recorded yet (start with: mg progress add <project> in-progress "<text>")']); // plan-exempt — plans/261210-progress-writers/plan.md (Phase 1, T250 c)
};

const importCmd = (rest) => {
  const { values, positionals } = parse(rest);
  if (positionals.length !== 1 || !values.project) throw new Error('usage: mg progress import <plan.md> --project <project>');
  const r = importPlan(writeRootOf(values), values.project, path.resolve(positionals[0]));
  say(values, r, [`${r.path}: ${r.added} line${r.added === 1 ? '' : 's'} added, ${r.skipped} already there`]);
};

const brief = (rest) => {
  const { values } = parse(rest);
  const text = briefText(lookOf(values), { staleDays: staleDaysOf(values['stale-days']), cwd: values.folder ? path.resolve(values.folder) : undefined });
  if (text) console.log(text);
};

const sync = (rest) => {
  const { values } = parse(rest);
  const root = writeRootOf(values);
  const r = syncProgress(root, { force: Boolean(values.force) });
  const push = values.push ? tryPush(root, { force: true }) : null;
  say(values, { ...r, ...(push ? { push } : {}) }, [r.committed ? `committed progress/ (${r.files} file${r.files === 1 ? '' : 's'})${push ? '' : '; nothing was pushed'}` : `nothing committed: ${r.reason}`, ...(push ? [pushText(push)] : [])]);
};

// plan-exempt — plans/261209-progress-auto/plan.md (Phase 1, T170): name the folder a project works in, or stop watching it
// A project can have several: each call adds one, and --remove takes out the folder given, or all of them when none is given.
const watch = (rest) => {
  const { values, positionals } = parse(rest);
  const root = writeRootOf(values);
  const [project, folder] = positionals;
  if (values.remove) {
    if (positionals.length !== 1 && positionals.length !== 2) throw new Error('usage: mg progress watch <project> [<folder>] --remove');
    const r = unwatchProject(root, project, { folder });
    // list and the app show the folders of every vault, so "nothing to remove here" must not read as "not watched any more"
    const held = everyVault().filter((v) => Object.hasOwn(readWatch(v.root), project)).map((v) => `the vault "${v.name}" (--root "${v.root}")`).join(', ');
    if (!r.removed && held) throw new Error(`${project} is not watched in ${root}, but in ${held}`);
    say(values, r, [!r.removed ? `${r.project} was not watched` : r.folders.length ? `${r.project} is still watched in ${r.folders.join(', ')}` : held ? `${r.project} is not watched any more in ${root}, but still in ${held}` : `${r.project} is not watched any more`]);
    return;
  }
  if (positionals.length !== 2) throw new Error('usage: mg progress watch <project> <folder> | watch <project> [<folder>] --remove');
  const r = watchProject(root, project, folder);
  say(values, r, [`watching ${r.folders.join(', ')} for ${r.project}; mg progress list tells you when files changed with no new line`]);
};

const COMMANDS = { add, show, list, import: importCmd, brief, sync, watch, where, nudge };

export async function runProgressCommand(sub, rest) {
  const run = COMMANDS[sub];
  if (!run) throw new Error(`unknown "mg progress" subcommand: ${sub ?? ''} (known: ${Object.keys(COMMANDS).join(', ')})`);
  return run(rest);
}
