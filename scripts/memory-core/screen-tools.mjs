// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 49, thresholds T136 to T138). living-docs-exempt — module of scripts/memory-core; documented in docs/memory-contract.md and the plan.
//
// Read-only MCP tools for the screens of the app, so an agent without a shell sees what a person sees. The agent and the screen share ONE API by construction.
// Here that API is the command
// `mg <group> <command> --json`: the routes of the app run exactly that command, and each tool below runs exactly that command and hands back its JSON. No logic
// is written twice, no file is read on a side path, nothing is cached, and the tests compare the tool's answer with the command's answer for the same data. If they
// ever differ, the bug is in the command, not in a client.
//
// These tools are NOT part of memory contract v1 (its eleven tools stay as they are: `TOOLS`, `OPTIONAL_TOOLS`, `toolsFor`, `callTool` do not change). The servers
// (stdio and http) wrap their `handle` with `withScreens`, which adds the tools to `tools/list` and answers `tools/call` for them.
// Everything above `WRITE_TOOLS` only looks: nothing writes, and no argument is a path or a free text (a number, a decimal or one plain id at most).
//
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, threshold T139): five tools CAN change something, each one a command that already plans first and writes only with
// `--apply`, and each with a way back. Without `apply:true` they only preview. With `apply:true` they run only when the person switched on "agents may write" (`agent-write.mjs`);
// no tool here can switch it. Their arguments are a list of note paths inside the vault (`.md`, never `..`, never absolute) or of preset ids, never a free text.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentWriteOn, allowedImportFolder, logAgentWrite } from './agent-write.mjs';
import { previewProgress, fileOf, MAX_METRICS, MAX_TEXT, STATUSES } from './progress.mjs'; // plan-exempt — plans/261208-progress-log/plan.md (Phase 1, T164): the progress tools check their arguments with the module's own rules

export const MG_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'mg-cli', 'mg.mjs');
export const TIMEOUT_MS = 120_000;
export const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
export const PAGE_CHARS = 30_000; // an MCP client often cuts a tool answer near 25,000 tokens: a longer answer is paged
export const DEFAULT_LIMIT = 50;

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const count = (name, min, max) => (v) => {
  if (!Number.isInteger(v) || v < min || v > max) throw new Error(`${name} must be an integer from ${min} to ${max}`);
  return v;
};
const decimal01 = (name) => (v) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) throw new Error(`${name} must be a number from 0 to 1`);
  return v;
};
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 54, T152): the five tools that look at the notes can be told which vault to look at, by its name in vaults.yaml; without a name they look at the first vault of the file.
const vaultName = (v) => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v)) throw new Error('vault must be the name of a vault of vaults.yaml: letters, digits, dots, dashes and underscores, at most 64 characters');
  return v;
};
const VAULT_FLAG = ['--vault', vaultName, { type: 'string', maxLength: 64, description: 'vault name (see mg_status); default: the first vault of vaults.yaml' }];
// plan-exempt — plans/261209-progress-auto/plan.md (Phase 1, T172): the progress log reads every vault that is on, so its own description (the shared one said "the first vault", which is wrong for it)
const PROGRESS_VAULT_FLAG = ['--vault', vaultName, { type: 'string', maxLength: 64, description: 'vault name; default: all that are on' }];

// name, the command (without --json), the flags it takes (argument name -> [flag, validator, schema]), and whether its answer holds text taken from notes.
const TOOLS = [
  { name: 'mg_status', command: ['memory', 'status'], about: 'the vaults of the memory service: mode, files indexed, files hidden or too large, and whether vector search is on (the Status screen)' },
  { name: 'mg_hygiene', command: ['memory', 'hygiene'], notes: true, flags: { vault: VAULT_FLAG }, about: 'what is wrong with the notes: broken links, exact duplicates, notes not touched for a long time (the Care screen)' },
  { name: 'mg_consolidate', command: ['memory', 'consolidate'], notes: true, flags: { similarity: ['--similarity', decimal01('similarity'), { type: 'number', minimum: 0, maximum: 1 }], vault: VAULT_FLAG }, about: 'groups of notes that say nearly the same thing (the Care screen)' },
  { name: 'mg_conflicts', command: ['memory', 'conflicts'], notes: true, flags: { similarity: ['--similarity', decimal01('similarity'), { type: 'number', minimum: 0, maximum: 1 }], top: ['--top', count('top', 1, 1000), { type: 'integer', minimum: 1, maximum: 1000 }], vault: VAULT_FLAG }, about: 'where facts or notes may disagree (the Care screen)' },
  { name: 'mg_review', command: ['memory', 'review'], notes: true, flags: { days: ['--days', count('days', 0, 36500), { type: 'integer', minimum: 0, maximum: 36500 }], top: ['--top', count('top', 1, 1000), { type: 'integer', minimum: 1, maximum: 1000 }], vault: VAULT_FLAG }, about: 'the old notes to look at first (the Care screen); it renews nothing' },
  { name: 'mg_dream', command: ['memory', 'dream'], notes: true, flags: { min: ['--min', count('min', 1, 100000), { type: 'integer', minimum: 1 }], top: ['--top', count('top', 1, 1000), { type: 'integer', minimum: 1, maximum: 1000 }], vault: VAULT_FLAG }, about: 'the topics that keep coming back in the notes (the Care screen)' },
  { name: 'mg_progress', command: ['progress', 'list'], notes: true, flags: { vault: PROGRESS_VAULT_FLAG, stale_days: ['--stale-days', count('stale_days', 1, 3650), { type: 'integer', minimum: 1, maximum: 3650, description: 'STALE after N days (default 7)' }] }, about: 'where each long project stands: last line, age, STALE, files changed with no new line' }, // plan-exempt — plans/261209-progress-auto/plan.md (Phase 1, T172)
  { name: 'mg_kg_list', command: ['memory', 'kg', 'list'], notes: true, about: 'every fact, the ended ones too, with its dates (the Facts screen)' },
  { name: 'mg_skills_board', command: ['skill', 'board'], when: 'Call it before you rely on a kept skill, to see if it still works.', about: 'the skill health table: uses, success rate, last use, eval score (the Skills screen)' }, // plan-exempt — plans/261218-jit-pointer/plan.md (Phase 2, T8): the situation in which to call, not only the screen; short, because the whole tool list has a size budget (screen-tools-annotations.test.mjs)
  { name: 'mg_skills_results', command: ['skill', 'results'], about: 'the saved skill measurements and the providers, with whether a key is stored and never the key (the Skills screen)' },
  { name: 'mg_features_list', command: ['features', 'list'], about: 'the features and which presets hold them (the Features screen)' },
  { name: 'mg_features_show', command: ['features', 'show'], id: true, about: 'one feature in full: what it does, its jobs, what it needs (the Features screen)' },
  { name: 'mg_tools_list', command: ['tools', 'list'], when: 'Call it before you install or run a tool, to see if it is already learned here.', about: 'the command-line tools, MCP servers, apps and services the brain learned, and whether each is on this machine (the Tools screen); it runs no install' }, // plan-exempt — plans/261218-jit-pointer/plan.md (Phase 2, T8)
  { name: 'mg_sources_list', command: ['source', 'list'], about: 'the source connections (Backlog, GitHub, a folder) and whether each is on; the name of a key variable, never a key (the Source connections screen)' },
  { name: 'mg_source_scopes', command: ['source', 'scopes'], about: 'the scopes the connections name and the project each belongs to (the Source connections screen)' },
  { name: 'mg_brain_status', command: ['brain', 'status'], about: 'the presets loaded and the features on (the Features screen)' },
];

const NOTE_PATH = (v) => {
  if (typeof v !== 'string' || v.length > 200 || !/^[A-Za-z0-9_][A-Za-z0-9 _./-]*\.md$/.test(v) || v.split('/').some((s) => s === '..' || s === '')) throw new Error('each path must be a note inside the vault: relative, ending in .md, no "..", no empty part, no line break');
  return v;
};
const PRESET_ID = (v) => {
  if (typeof v !== 'string' || !ID.test(v)) throw new Error('each id must be a plain preset id: lower-case letters, digits, dots, dashes and underscores');
  return v;
};

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 53, threshold T148): four more tools that change something. Each one checks its own arguments with a tight pattern (never a free text that could become an option
// or a path), and says what it would do before it does it. `prepare(args, env)` returns the command to preview, the command to apply, an optional longer timeout and an optional `shape` for the preview answer.
const only = (args, keys) => {
  for (const k of Object.keys(args)) if (!keys.includes(k)) throw new Error(`unknown argument: ${k}`);
  if (args.apply !== undefined && typeof args.apply !== 'boolean') throw new Error('apply must be true or false');
};
const matches = (name, re, what) => (v) => {
  if (typeof v !== 'string' || !re.test(v) || v.includes('..')) throw new Error(`${name} must be ${what}`);
  return v;
};
const oneLine = (name, max) => (v) => {
  if (typeof v !== 'string' || v.length === 0 || v.length > max || /[\x00-\x1f\x7f]/.test(v)) throw new Error(`${name} must be one line of text, at most ${max} characters`);
  return v;
};
const SOURCES = ['backlog', 'github', 'folder'];
const featureId = matches('id', /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/, '3 to 64 characters: lower-case letters, digits and hyphens');
const scopeOf = matches('scope', /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/, 'a code such as owner/repo: letters, digits, dots, dashes, underscores and slashes, at most 100 characters');
const projectOf = matches('project', /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, 'a project name: letters, digits, dots, dashes and underscores, at most 64 characters');
const skillOf = matches('skill', /^[a-z0-9][a-z0-9._-]{0,63}$/, 'a skill id: lower-case letters, digits, dots, dashes and underscores');
const modelOf = matches('model', /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/, 'the name of a model you pulled in Ollama, for example qwen2.5:0.5b');
const intoOf = matches('into', /^[A-Za-z0-9][A-Za-z0-9 _./-]{0,99}$/, 'a folder inside the vault, written like notes/imported');
const CUSTOM_TOOLS = [
  {
    name: 'mg_import',
    about: 'copy the .md and .txt files of a folder into the vault (under imported/<name>; never overwrites, skips secrets and hidden files). Only a folder inside one the owner allowed (mg memory agent-write roots add <folder>); with none allowed it refuses. There is no undo command: the way back is to delete the folder it made',
    schema: { folder: { type: 'string', description: 'a full path of a folder inside a folder the owner allowed for import' }, into: { type: 'string', description: 'a folder inside the vault to copy into (default imported/<name of the folder>)' } },
    required: ['folder'],
    prepare(args, env) {
      only(args, ['folder', 'into', 'apply']);
      const folder = allowedImportFolder(args.folder, env);
      const into = args.into === undefined ? [] : [`--into=${intoOf(args.into)}`];
      const argv = (apply) => ['memory', 'import', folder, ...into, ...(apply ? ['--apply'] : []), '--json'];
      return { preview: argv(false), apply: argv(true) };
    },
  },
  {
    name: 'mg_source_map',
    about: 'put a code (a repository or a ticket scope) of a source under a project of the project registry, or take it out with remove:true, which is its undo. Without apply:true it shows which project the code belongs to now',
    schema: { source: { type: 'string', enum: SOURCES }, scope: { type: 'string', description: 'the code, for example owner/repo' }, project: { type: 'string', description: 'the name of the project' }, remove: { type: 'boolean', description: 'true: take the code out of the project instead' } },
    required: ['source', 'scope', 'project'],
    prepare(args) {
      only(args, ['source', 'scope', 'project', 'remove', 'apply']);
      if (!SOURCES.includes(args.source)) throw new Error(`source must be one of ${SOURCES.join(', ')}`);
      if (args.remove !== undefined && typeof args.remove !== 'boolean') throw new Error('remove must be true or false');
      const source = args.source;
      const scope = scopeOf(args.scope);
      const project = projectOf(args.project);
      const remove = args.remove === true;
      return {
        preview: ['source', 'scopes', '--json'],
        apply: ['source', 'map', source, scope, project, ...(remove ? ['--remove'] : []), '--json'],
        shape: (value) => {
          const entry = (value?.scopes ?? []).find((s) => s.source === source && s.scope === scope);
          return { apply: false, source, scope, project, remove, known: Boolean(entry), current: entry ? entry.projects : null, note: 'Nothing was changed. This is what the project registry says now; apply:true does the change.' };
        },
      };
    },
  },
  {
    name: 'mg_features_add',
    about: 'write one feature declaration of your own (a feature.yaml with a name and a sentence, nothing to run) into ~/.config/memorygrid/features/<id>/. The way back is to delete that folder',
    schema: { id: { type: 'string', description: '3 to 64 characters: lower-case letters, digits, hyphens' }, name: { type: 'string', description: 'a short name, at most 80 characters, one line' }, plain: { type: 'string', description: 'one sentence about what it does for a person, at most 200 characters, one line' } },
    required: ['id'],
    prepare(args) {
      only(args, ['id', 'name', 'plain', 'apply']);
      const id = featureId(args.id);
      const name = args.name === undefined ? null : oneLine('name', 80)(args.name);
      const plain = args.plain === undefined ? null : oneLine('plain', 200)(args.plain);
      return {
        preview: ['features', 'list', '--json'],
        apply: ['features', 'add', id, '--scaffold', ...(name ? [`--name=${name}`] : []), ...(plain ? [`--plain=${plain}`] : []), '--json'],
        shape: (value) => {
          const held = (value?.features ?? []).some((f) => f.id === id);
          return { apply: false, id, exists: held, wouldWrite: !held, note: held ? 'A feature with this id already exists: apply:true would be refused.' : 'Nothing was changed. apply:true writes one feature.yaml of your own.' };
        },
      };
    },
  },
  {
    name: 'mg_skill_eval',
    about: 'measure a skill with a model of Ollama on this machine (no key, nothing leaves the machine): every case with the skill and without it. Without apply:true it says how many calls it would make. With apply:true it runs them, takes time, and writes one report into the vault (skill-evals/)',
    schema: { skill: { type: 'string', description: 'the id of the skill' }, model: { type: 'string', description: 'a model you pulled in Ollama, for example qwen2.5:0.5b (needed with apply:true)' } },
    required: ['skill'],
    prepare(args) {
      only(args, ['skill', 'model', 'apply']);
      const skill = skillOf(args.skill);
      if (args.model === undefined && args.apply === true) throw new Error('model is needed to run the measurement');
      const model = args.model === undefined ? null : modelOf(args.model);
      return {
        preview: ['skill', 'eval', skill, '--plan', '--json'],
        apply: ['skill', 'eval', skill, '--provider=ollama', `--model=${model}`, '--yes', '--json'],
        timeoutMs: 900_000,
      };
    },
  },
  // plan-exempt — plans/261209-progress-route/plan.md (Phase 1, T193): one line added to the progress log; `project` may be left out (the folder the server works in names it); the preview is `mg progress where`, so nothing is written without apply:true
  {
    name: 'mg_progress_add',
    about: 'add ONE line to a project\'s progress log: status, one line of text, up to 5 numbers. Append only. Without apply:true it shows the line',
    schema: {
      project: { type: 'string', description: 'lowercase letters, digits, dashes; leave out to use your working folder' },
      status: { type: 'string', enum: STATUSES },
      text: { type: 'string', maxLength: MAX_TEXT, description: 'one line, no secrets' },
      metrics: { type: 'array', maxItems: MAX_METRICS, items: { type: 'string' }, description: 'name=value, e.g. fps=58' },
      new: { type: 'boolean', description: 'true: a new project even if its name looks like another' },
    },
    required: ['status', 'text'],
    prepare(args) {
      only(args, ['project', 'status', 'text', 'metrics', 'new', 'apply']);
      if (args.new !== undefined && typeof args.new !== 'boolean') throw new Error('new must be true or false');
      const metrics = args.metrics ?? [];
      const shown = previewProgress({ project: args.project, status: args.status, text: args.text, metrics }); // throws on anything bad, before any program starts
      const named = args.project !== undefined;
      return {
        preview: named ? ['progress', 'where', '--project', args.project, '--json'] : ['progress', 'where', '--json'],
        apply: ['progress', 'add', '--json', ...metrics.flatMap((m) => ['--metric', m]), ...(args.new === true ? ['--new'] : []), '--', ...(named ? [args.project] : []), args.status, args.text], // after "--" a text that starts with a dash is still text
        shape: (value) => {
          if (named) return { apply: false, project: args.project, path: shown.path, wouldWrite: shown.line, exists: Boolean(value?.exists), last: value?.entries ? value.last : null, didYouMean: value?.did_you_mean ?? null, note: value?.did_you_mean && args.new !== true ? `Nothing was changed. This name looks like "${value.did_you_mean}": apply:true would be refused unless it is meant (new:true).` : 'Nothing was changed. apply:true adds this one line at the end of the file.' };
          if (!value?.project && value?.default) return { apply: false, project: value.default, path: fileOf(value.default), wouldWrite: shown.line, from: 'default', note: `Nothing was changed. No project was given and nothing is watched, so the line goes to the default project "${value.default}"; apply:true adds this one line.` }; // plan-exempt — plans/261210-default-project/plan.md (Phase 1, T280 c): the same project and file the write will use
          if (!value?.project) return { apply: false, project: null, wouldWrite: null, watched: value?.watched ?? [], note: 'Nothing was changed. No project was given and the working folder of this server is not inside a watched folder: give project, or watch the folder (mg progress watch).' };
          return { apply: false, project: value.project, path: fileOf(value.project), wouldWrite: shown.line, from: 'working folder', note: 'Nothing was changed. The project comes from the working folder of this server; apply:true adds this one line.' }; // plan-exempt — plans/261210-progress-writers/plan.md (Phase 2, T260 d): the file this machine writes, not a hard-coded path
        },
      };
    },
  },
];
// name, the command, the list it takes (key, most items, check, schema text) and what it does. Every one is `mg <command> <list…> [--apply] --json`.
const WRITE_TOOLS = [
  { name: 'mg_review_renew', command: ['memory', 'review', '--renew'], list: { key: 'paths', max: 20, check: NOTE_PATH, text: 'note paths inside the vault, as the review list shows them (for example notes/old.md)' }, about: 'mark old notes as looked at: only their modification date changes, and mg_review_undo puts it back (the Care screen)' },
  { name: 'mg_review_undo', command: ['memory', 'review', '--undo'], about: 'put back the modification dates the latest renew changed (the Care screen)' },
  { name: 'mg_brain_preset_add', command: ['brain', 'preset', 'add'], list: { key: 'ids', max: 10, check: PRESET_ID, text: 'preset ids from mg_brain_status or the Features screen' }, about: 'turn on the features of one or more presets; mg_brain_undo puts it back (the Features screen)' },
  { name: 'mg_brain_preset_remove', command: ['brain', 'preset', 'remove'], list: { key: 'ids', max: 10, check: PRESET_ID, text: 'preset ids from mg_brain_status or the Features screen' }, about: 'turn off the features of one or more presets; mg_brain_undo puts it back (the Features screen)' },
  { name: 'mg_brain_undo', command: ['brain', 'undo'], about: 'put back what the latest preset change did (the Features screen)' },
];

const pagingProps = {
  limit: { type: 'integer', minimum: 1, maximum: 1000, description: `page size of the longest list (default ${DEFAULT_LIMIT} once the answer is long)` }, // plan-exempt — plans/261209-progress-auto/plan.md (Phase 1, T172): shorter words, same meaning
  offset: { type: 'integer', minimum: 0, description: 'start of the page' },
};

// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 2): `annotations` for the 26 tools (measured 0 of 26 before; the 11 memory tools and every tool of Basic Memory carry them). The 16 readers only read.
// The 10 writers preview first, need the owner's "agents may write" switch and delete nothing, so `destructiveHint` is false (the contract's rule: "adds or ends, never deletes"). `idempotentHint` is claimed
// only where repeating the call was run and changed nothing more: renew (the date is set again), review undo (the second call says there is nothing to undo), a preset add or remove (the second call is
// refused). `mg brain undo` is not: its second call undoes an older change (measured 2026-12-12). Import, source map, features add, skill measurement and progress add were not checked, so they claim nothing.
const READ_HINTS = { readOnlyHint: true, openWorldHint: false };
const IDEMPOTENT_WRITES = new Set(['mg_review_renew', 'mg_review_undo', 'mg_brain_preset_add', 'mg_brain_preset_remove']);
const writeHints = (name) => ({ readOnlyHint: false, destructiveHint: false, idempotentHint: IDEMPOTENT_WRITES.has(name), openWorldHint: name === 'mg_skill_eval' }); // a skill measurement can reach a model API or a command outside the vault

/** The tool definitions as `tools/list` shows them. */
export const SCREEN_TOOL_DEFS = [...TOOLS.map((t) => ({
  name: t.name,
  annotations: READ_HINTS,
  description: `Read only. Changes nothing. ${t.when ? `${t.when} ` : ''}Returns what the app shows for ${t.about}. Runs \`mg ${[...t.command, '--json'].join(' ')}\`.`, // plan-exempt — plans/261218-jit-pointer/plan.md (Phase 2, T8): an optional `when`, the first sentence after the fixed prefix
  inputSchema: {
    type: 'object',
    properties: {
      ...(t.id ? { id: { type: 'string', description: 'the id of the feature, for example engine-cli' } } : {}),
      ...Object.fromEntries(Object.entries(t.flags ?? {}).map(([k, [, , schema]]) => [k, schema])),
      ...pagingProps,
    },
    ...(t.id ? { required: ['id'] } : {}),
    additionalProperties: false,
  },
})), ...WRITE_TOOLS.map((t) => ({
  name: t.name,
  annotations: writeHints(t.name),
  description: `Can change things, but only after a preview. Without apply:true it only says what it would change. apply:true works only when the owner switched on "agents may write" (mg memory agent-write on); you cannot switch it on. It will ${t.about}. Runs \`mg ${[...t.command, ...(t.list ? [`<${t.list.key}>`] : []), '[--apply]', '--json'].join(' ')}\`.`,
  inputSchema: {
    type: 'object',
    properties: {
      ...(t.list ? { [t.list.key]: { type: 'array', minItems: 1, maxItems: t.list.max, items: { type: 'string' }, description: t.list.text } } : {}),
      apply: { type: 'boolean', description: 'true: do it (needs "agents may write"); else preview only' },
    },
    ...(t.list ? { required: [t.list.key] } : {}),
    additionalProperties: false,
  },
})), ...CUSTOM_TOOLS.map((t) => ({
  name: t.name,
  annotations: writeHints(t.name),
  description: `Can change things, but only after a preview. Without apply:true it only says what it would do. apply:true works only when the owner switched on "agents may write" (mg memory agent-write on); you cannot switch it on. It will ${t.about}.`,
  inputSchema: {
    type: 'object',
    properties: { ...t.schema, apply: { type: 'boolean', description: 'true: do it (needs "agents may write"); else preview only' } },
    required: t.required,
    additionalProperties: false,
  },
}))];
export const SCREEN_TOOL_NAMES = new Set([...TOOLS, ...WRITE_TOOLS, ...CUSTOM_TOOLS].map((t) => t.name));
const byName = new Map([...TOOLS, ...[...WRITE_TOOLS, ...CUSTOM_TOOLS].map((t) => ({ ...t, write: true }))].map((t) => [t.name, t]));

/** The arguments of the command for a call, or an Error that says what is wrong. No call starts a program before this passes. */
export function argvFor(name, args = {}, env = process.env) {
  const tool = byName.get(name);
  if (!tool) throw new Error(`unknown tool: ${name}`);
  if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new Error('arguments must be an object');
  if (tool.write) {
    if (tool.prepare) {
      const p = tool.prepare(args, env); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 53, T148): the four tools that check their own arguments; it throws before any program starts
      return args.apply === true ? p.apply : p.preview;
    }
    const allowedWrite = new Set(['apply', ...(tool.list ? [tool.list.key] : [])]);
    for (const k of Object.keys(args)) if (!allowedWrite.has(k)) throw new Error(`unknown argument: ${k}`);
    if (args.apply !== undefined && typeof args.apply !== 'boolean') throw new Error('apply must be true or false');
    const items = [];
    if (tool.list) {
      const v = args[tool.list.key];
      if (!Array.isArray(v) || v.length < 1 || v.length > tool.list.max) throw new Error(`${tool.list.key} must be a list of 1 to ${tool.list.max}`);
      for (const x of v) items.push(tool.list.check(x));
    }
    return [...tool.command, ...items, ...(args.apply === true ? ['--apply'] : []), '--json'];
  }
  const allowed = new Set([...Object.keys(tool.flags ?? {}), ...(tool.id ? ['id'] : []), 'limit', 'offset']);
  for (const k of Object.keys(args)) if (!allowed.has(k)) throw new Error(`unknown argument: ${k}`);
  const argv = [...tool.command];
  if (tool.id) {
    if (typeof args.id !== 'string' || !ID.test(args.id)) throw new Error('id must be a plain feature id: lower-case letters, digits, dots, dashes and underscores');
    argv.push(args.id);
  }
  for (const [k, [flag, check]] of Object.entries(tool.flags ?? {})) if (args[k] !== undefined) argv.push(`${flag}=${check(args[k])}`);
  argv.push('--json');
  if (args.limit !== undefined) count('limit', 1, 1000)(args.limit);
  if (args.offset !== undefined) count('offset', 0, 1_000_000)(args.offset);
  return argv;
}

/** A long answer is cut in pages at its longest list; a short one, with no `limit` asked, is returned as the command printed it. */
export function pageResult(value, { limit, offset } = {}) {
  const asked = limit !== undefined || offset !== undefined;
  if (!asked && JSON.stringify(value).length <= PAGE_CHARS) return value;
  const size = limit ?? DEFAULT_LIMIT;
  const from = offset ?? 0;
  if (Array.isArray(value)) {
    return { items: value.slice(from, from + size), paging: { key: null, total: value.length, offset: from, limit: size, truncated: from + size < value.length } };
  }
  if (value !== null && typeof value === 'object') {
    let key = null;
    for (const [k, v] of Object.entries(value)) if (Array.isArray(v) && (key === null || v.length > value[key].length)) key = k;
    if (key !== null) return { ...value, [key]: value[key].slice(from, from + size), paging: { key, total: value[key].length, offset: from, limit: size, truncated: from + size < value[key].length } };
  }
  return value;
}

const failure = (message) => ({ isError: true, content: [{ type: 'text', text: message }] });

function runMg(argv, { mgPath, env, cwd, timeoutMs, maxBytes, nodePath }) {
  return new Promise((resolve) => {
    const child = spawn(nodePath, [mgPath, ...argv], { env, cwd, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, T142): read the pipes as text, so a character of several bytes that falls on the edge of two chunks is not cut in two (it became U+FFFD in a long answer)
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    let out = '';
    let err = '';
    let done = false;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish({ error: `mg did not answer within ${Math.round(timeoutMs / 1000)} seconds` }); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; if (out.length > maxBytes) { child.kill('SIGKILL'); finish({ error: `mg printed more than ${maxBytes} bytes` }); } });
    child.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
    child.on('error', (e) => finish({ error: String(e.message) }));
    child.on('close', (code) => finish(code === 0 ? { out } : { out, error: (err.split('\n').filter((l) => l.trim() && !/ExperimentalWarning|--trace-warnings/.test(l))[0] ?? `mg exited with ${code}`).slice(0, 400) }));
  });
}

/** Runs one tool. Never throws: a bad call is an isError result. `notice` is the UNTRUSTED DATA text of the server, added after an answer that holds text from notes. */
export async function callScreenTool(name, args = {}, { notice = '', mgPath = MG_PATH, env = process.env, cwd = process.cwd(), timeoutMs = TIMEOUT_MS, maxBytes = MAX_OUTPUT_BYTES, nodePath = process.execPath } = {}) {
  let argv;
  try {
    argv = argvFor(name, args, env);
  } catch (e) {
    return failure(String(e.message));
  }
  if (byName.get(name).write && args.apply === true && !agentWriteOn(env)) return failure(`${name}: nothing was changed. "Agents may write" is off. The owner turns it on with: mg memory agent-write on (or the switch on the Agent integration screen). Without apply:true this tool only previews.`);
  const tool = byName.get(name);
  const prep = tool.prepare ? tool.prepare(args, env) : null; // its arguments passed argvFor, so this cannot throw
  const r = await runMg(argv, { mgPath, env, cwd, timeoutMs: args.apply === true && prep?.timeoutMs ? prep.timeoutMs : timeoutMs, maxBytes, nodePath });
  if (r.error) return failure(`${name}: ${r.error}`);
  let value;
  try {
    value = JSON.parse(r.out);
  } catch {
    return failure(`${name}: mg did not print JSON`);
  }
  if (prep?.shape && args.apply !== true) value = prep.shape(value); // a tool whose own command has no preview answers a preview from a command that only reads
  const paged = pageResult(value, { limit: args.limit, offset: args.offset });
  const content = [{ type: 'text', text: JSON.stringify(paged) }];
  if (byName.get(name).notes && notice) content.push({ type: 'text', text: notice });
  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 51, T143): an applied change is written down so the app can tell the person; a preview or a refusal never gets here with apply:true
  if (byName.get(name).write && args.apply === true) {
    try {
      logAgentWrite(writeEntry(name, value), env);
    } catch (e) {
      content.push({ type: 'text', text: `The change was made, but it could not be written in the log the app reads to tell the person (${String(e.message).slice(0, 120)}).` });
    }
  }
  return { content };
}

// What the log says about an applied change: the tool, a short plain sentence, the tool that undoes it, and the numbers the app needs to say it in its own words.
function writeEntry(name, value) {
  const ids = Array.isArray(value?.ids) ? value.ids.map(String) : [];
  switch (name) {
    case 'mg_review_renew': return { tool: name, what: `renewed ${value?.renewed ?? 0} old note(s)`, undo: 'mg_review_undo', detail: { n: value?.renewed ?? 0, ids: [] } };
    case 'mg_review_undo': return { tool: name, what: `put back the dates of ${value?.restored ?? 0} note(s)`, undo: '', detail: { n: value?.restored ?? 0, ids: [] } };
    case 'mg_brain_preset_add': return { tool: name, what: `turned on preset(s) ${ids.join(', ')}`, undo: 'mg_brain_undo', detail: { n: ids.length, ids } };
    case 'mg_brain_preset_remove': return { tool: name, what: `turned off preset(s) ${ids.join(', ')}`, undo: 'mg_brain_undo', detail: { n: ids.length, ids } };
    case 'mg_import': return { tool: name, what: `imported ${value?.counts?.copy ?? 0} file(s)`, undo: '', detail: { n: value?.counts?.copy ?? 0, ids: [] } };
    case 'mg_source_map': return { tool: name, what: `${value?.assigned === false ? 'took out' : 'put'} ${value?.scope ?? ''} ${value?.assigned === false ? 'of' : 'under'} ${value?.project ?? ''}`, undo: 'mg_source_map', detail: { n: value?.changed ? 1 : 0, ids: [String(value?.scope ?? ''), String(value?.project ?? ''), value?.assigned === false ? 'remove' : 'assign'] } };
    case 'mg_features_add': return { tool: name, what: `wrote the feature ${value?.id ?? ''}`, undo: '', detail: { n: 1, ids: [String(value?.id ?? '')] } };
    case 'mg_progress_add': return { tool: name, what: `added a progress line to ${value?.path ?? 'a project'}`, undo: '', detail: { n: 1, ids: [String(value?.path ?? '')] } };
    case 'mg_skill_eval': return { tool: name, what: `measured the skill ${value?.skill ?? ''}`, undo: '', detail: { n: value?.calls ?? 0, ids: [String(value?.skill ?? '')] } };
    default: return { tool: name, what: 'undid the last preset change', undo: '', detail: { n: ids.length, ids } };
  }
}

// plan-exempt — plans/261223-public-pm-ready/plan.md (Phase 4): the short list, for a small machine or a small quota. What is left out still runs as a command (`mg ...`).
export const LIGHT_TOOLS = new Set(['memory_search', 'memory_get', 'memory_capture', 'memory_kg_add', 'memory_kg_query', 'mg_progress', 'mg_progress_add']);

/** Runs `mg <argv>` for a tool set that lives elsewhere (scripts/pm/mcp-tools.mjs): resolves with { stdout }, rejects with the error line and with what was printed (a check that finds problems prints them and exits 1). A refresh of tickets can take minutes. */
export async function runMgCommand(argv, { env = process.env, cwd = process.cwd(), timeoutMs = 900_000, mgPath = MG_PATH } = {}) {
  const r = await runMg(argv, { mgPath, env, cwd, timeoutMs, maxBytes: 64 * MAX_OUTPUT_BYTES, nodePath: process.execPath });
  if (r.error) throw Object.assign(new Error(r.error), { stdout: r.out ?? '' });
  return { stdout: r.out };
}

/**
 * `handle` of a server, plus the screen tools: they appear in `tools/list` and `tools/call` answers them. Every other message goes through unchanged.
 * `light` lists only LIGHT_TOOLS. `more` is a further tool set, { defs, has(name), call(name, args) }, listed whole in both cases.
 */
export const withScreens = (handleFn, { light = false, more = null, ...opts } = {}) => async (backend, msg) => {
  if (msg?.id !== undefined && msg.method === 'tools/list') {
    const base = await handleFn(backend, msg);
    if (!base?.result?.tools) return base;
    const all = [...base.result.tools, ...SCREEN_TOOL_DEFS];
    return { ...base, result: { ...base.result, tools: [...(light ? all.filter((t) => LIGHT_TOOLS.has(t.name)) : all), ...(more?.defs ?? [])] } };
  }
  if (msg?.id !== undefined && msg.method === 'tools/call') {
    const { name, arguments: args = {} } = msg.params ?? {};
    if (more?.has(name)) return { jsonrpc: '2.0', id: msg.id, result: await more.call(name, args) };
    if (SCREEN_TOOL_NAMES.has(name)) return { jsonrpc: '2.0', id: msg.id, result: await callScreenTool(name, args, opts) };
  }
  return handleFn(backend, msg);
};
