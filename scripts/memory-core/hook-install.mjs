// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 12, threshold T16; Phase 11b, threshold T17). living-docs-exempt — see the plan.
//
// `mg memory hook add|remove|status <host> [--kind=recall|usage|progress]`: put one of three hooks into an agent host, and take it out again.
//   recall (default)  recall-hook.mjs: before each prompt, remind the agent of notes that share the words of the question.
//   usage             usage-hook.mjs: append one line to the skill usage log whenever the agent uses a skill (see skill-usage.mjs for what is written and what counts).
//   progress          progress-hook.mjs: a new session starts with the progress brief, and a turn that ends with unrecorded changes is asked once for a line (plans/261223-public-pm-ready/plan.md, Phase 1).
// Per host:
//   claude-code  handlers under `hooks.<Event>` in settings.json (code.claude.com/docs/en/hooks: a command hook gets the event JSON on stdin; on UserPromptSubmit its plain stdout
//                is added to the context; the handler's `timeout` is in seconds and a hook that reaches it is cancelled, its output discarded, the work goes on; read 2026-12-04).
//                recall: UserPromptSubmit. usage: PostToolUse and PostToolUseFailure with matcher "Skill", and UserPromptExpansion.
//   omp          a module `<agent dir>/hooks/pre/memorygrid-*.js` (omp docs hooks.md and extensions.md: user hooks are discovered in `<agentDir>/hooks/pre/*.{ts,js}`, default
//                ~/.omp/agent). recall: a `before_agent_start` handler that returns a hidden message. usage: a `tool_result` handler that notes a `read` of `skill://<name>`.
// Nothing is written without `apply`. With it: the exact lines are shown first by the preview, a copy of the file is kept before it is changed, a second `add` changes nothing,
// and `remove` puts back the bytes the file had before `add` (when nobody changed the file since), or removes only this hook (when somebody did). Each kind has its own record.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { shellQuote } from './connect.mjs';

export const HOST_NAMES = ['claude-code', 'omp'];
const HERE = path.dirname(fileURLToPath(import.meta.url));
const HANDLER_TIMEOUT_SECONDS = 5;

/** The hooks: what runs, how to recognise it in a settings file, where each host keeps it. */
const KINDS = {
  recall: {
    script: 'recall-hook.mjs',
    marker: 'memory-core/recall-hook.mjs',
    stateKey: (host) => host,
    claude: [{ event: 'UserPromptSubmit', statusMessage: 'Looking in your notes' }],
    ompFile: 'memorygrid-recall.js',
    ompMark: 'mg memory hook add omp',
    ompRemove: 'mg memory hook remove omp',
  },
  usage: {
    script: 'usage-hook.mjs',
    marker: 'memory-core/usage-hook.mjs',
    stateKey: (host) => `${host}-usage`,
    claude: [{ event: 'PostToolUse', matcher: 'Skill' }, { event: 'PostToolUseFailure', matcher: 'Skill' }, { event: 'UserPromptExpansion' }],
    ompFile: 'memorygrid-skill-usage.js',
    ompMark: 'mg memory hook add omp --kind=usage',
    ompRemove: 'mg memory hook remove omp --kind=usage',
  },
  progress: {
    script: 'progress-hook.mjs',
    marker: 'memory-core/progress-hook.mjs',
    stateKey: (host) => `${host}-progress`,
    claude: [{ event: 'SessionStart', matcher: 'startup|clear' }, { event: 'Stop' }],
    ompFile: 'memorygrid-progress.js',
    ompMark: 'mg memory hook add omp --kind=progress',
    ompRemove: 'mg memory hook remove omp --kind=progress',
  },
};
export const KIND_NAMES = Object.keys(KINDS);
const LABELS = { recall: 'recall hook', usage: 'skill usage log hook', progress: 'progress log hook' };
export const hookLabel = (kindName) => LABELS[kindName];
export const HOOK_SCRIPT = path.join(HERE, KINDS.recall.script);
export const USAGE_SCRIPT = path.join(HERE, KINDS.usage.script);

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file) : null);

/** Where the files of this tool live: the state of an install and the copy made before a file was changed. Not in the agent's own folder. */
export const stateDir = (env = process.env, home = os.homedir()) => path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'memorygrid', 'hooks');
const stateFile = (key, env, home) => path.join(stateDir(env, home), `${key}.json`);

function loadState(key, env, home) {
  try {
    return JSON.parse(fs.readFileSync(stateFile(key, env, home), 'utf8'));
  } catch {
    return null;
  }
}

/** The lines of `after` that are not in `before`, and the other way round, in order: `+ ` and `- ` lines of a plain longest-common-subsequence diff. */
export function diffLines(before, after) {
  const a = before === null ? [] : before.split('\n');
  const b = after === null ? [] : after.split('\n');
  const lcs = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { i++; j++; }
    else if (i < a.length && (j === b.length || lcs[i + 1][j] >= lcs[i][j + 1])) out.push(`- ${a[i++]}`);
    else out.push(`+ ${b[j++]}`);
  }
  return out;
}

// ---------------------------------------------------------------- Claude Code

const claudeFile = ({ settings, env, home }) => settings || path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json');

const handlerOf = (entry, nodePath, hookPath) => ({ type: 'command', command: `${shellQuote(nodePath)} ${shellQuote(hookPath)}`, timeout: HANDLER_TIMEOUT_SECONDS, ...(entry.statusMessage ? { statusMessage: entry.statusMessage } : {}) });

/** The settings text with the structure of `data` written back in the file's own indentation and with its trailing newline. */
function serialize(original, data) {
  const text = original ?? '';
  const indent = /^([ \t]+)"/m.exec(text)?.[1] ?? '  ';
  return `${JSON.stringify(data, null, indent)}${text === '' || text.endsWith('\n') ? '\n' : ''}`;
}

function parseSettings(buf, file) {
  if (buf === null) return { data: {}, text: null };
  const text = buf.toString('utf8');
  if (text.trim() === '') return { data: {}, text };
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`${file} is not valid JSON (${e.message}); it was not touched`);
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${file} does not hold a JSON object; it was not touched`);
  return { data, text };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const groupsOf = (data, event) => (Array.isArray(data.hooks?.[event]) ? data.hooks[event] : []);
const eventsOf = (data) => (isObject(data.hooks) ? Object.keys(data.hooks) : []);
const oursIn = (h, kind) => typeof h?.command === 'string' && h.command.includes(kind.marker);
const findOurs = (data, kind, events = eventsOf(data)) => events.flatMap((event) => groupsOf(data, event).flatMap((g, gi) => (Array.isArray(g?.hooks) ? g.hooks.map((h, hi) => ({ event, gi, hi, h, matcher: g.matcher })) : []))).filter((x) => oursIn(x.h, kind));

/** Takes every handler of this kind out of `next`, and the groups and events that were left empty by it. */
function dropOurs(next, kind) {
  for (const event of eventsOf(next)) {
    if (!Array.isArray(next.hooks[event])) continue;
    for (const g of next.hooks[event]) if (Array.isArray(g?.hooks)) g.hooks = g.hooks.filter((h) => !oursIn(h, kind));
    next.hooks[event] = next.hooks[event].filter((g) => !Array.isArray(g?.hooks) || g.hooks.length > 0);
    if (next.hooks[event].length === 0) delete next.hooks[event];
  }
  if (isObject(next.hooks) && Object.keys(next.hooks).length === 0) delete next.hooks;
}

function claudePlan({ kind, action, file, buf, nodePath, hookPath, state }) {
  const { data, text } = parseSettings(buf, file);
  const found = findOurs(data, kind);
  const wants = kind.claude.map((entry) => ({ entry, handler: handlerOf(entry, nodePath, hookPath) }));
  if (action === 'status') return { installed: found.length > 0, command: found[0]?.h.command ?? null, text, next: text, changed: false };
  if (action === 'add') {
    const exact = wants.every(({ entry, handler }) => {
      const here = found.filter((x) => x.event === entry.event);
      return here.length === 1 && here[0].h.command === handler.command && here[0].h.timeout === handler.timeout && here[0].matcher === entry.matcher;
    }) && found.length === wants.length;
    if (exact) return { installed: true, text, next: text, changed: false, note: 'already installed: nothing to change' };
    const next = structuredClone(data);
    for (const { entry, handler } of wants) {
      const here = findOurs(next, kind, [entry.event]);
      if (here.length > 0) {
        // Installed with another command (the app moved, say): replace that handler in place and drop any duplicate.
        const keep = here[0];
        next.hooks[entry.event][keep.gi].hooks[keep.hi] = handler;
        if (entry.matcher !== undefined && next.hooks[entry.event][keep.gi].hooks.length === 1) next.hooks[entry.event][keep.gi].matcher = entry.matcher;
        for (const dup of here.slice(1).reverse()) next.hooks[entry.event][dup.gi].hooks.splice(dup.hi, 1);
        next.hooks[entry.event] = next.hooks[entry.event].filter((g) => !Array.isArray(g?.hooks) || g.hooks.length > 0);
      } else {
        next.hooks = isObject(next.hooks) ? next.hooks : {};
        next.hooks[entry.event] = [...groupsOf(next, entry.event), { ...(entry.matcher !== undefined ? { matcher: entry.matcher } : {}), hooks: [handler] }];
      }
    }
    // A handler of this kind under an event the kind no longer uses goes too.
    for (const x of findOurs(next, kind)) if (!wants.some((w) => w.entry.event === x.event)) dropOurs(next, kind);
    return { installed: found.length > 0, text, next: serialize(text, next), changed: true };
  }
  // remove
  if (found.length === 0) return { installed: false, text, next: text, changed: false, note: 'not installed: nothing to remove' };
  const current = buf === null ? null : sha(buf);
  if (state && state.file === file && state.wrote_sha256 === current && !state.edited) {
    // Nobody changed the file since add: put back exactly what was there.
    return { installed: true, text, next: state.original === null ? null : fs.readFileSync(state.backup, 'utf8'), changed: true, restore: true };
  }
  const next = structuredClone(data);
  dropOurs(next, kind);
  return { installed: true, text, next: serialize(text, next), changed: true, note: 'the file was changed since the hook was added, so only this hook is taken out and the rest of the file is kept as it is now (its layout may be normalised)' };
}

// ---------------------------------------------------------------- omp

const ompFile = ({ kind, agentDir, env, home }) => path.join(agentDir || env.PI_CODING_AGENT_DIR || path.join(home, '.omp', 'agent'), 'hooks', 'pre', kind.ompFile);

export function ompModule(nodePath, hookPath) {
  return `// Written by "${KINDS.recall.ompMark}" (MemoryGrid). Remove it with "${KINDS.recall.ompRemove}".
// Before each prompt it asks the MemoryGrid recall hook for notes of yours that share the words of the question and hands them to the agent as a hidden message.
// It never delays or fails a prompt: any error, or no answer within a few seconds, means no message.
import { execFile } from 'node:child_process';

const NODE = ${JSON.stringify(nodePath)};
const SCRIPT = ${JSON.stringify(hookPath)};
const WAIT_MS = 2500;

export default function (pi) {
  pi.on('before_agent_start', async (event) => {
    try {
      if (event.reason === 'revive') return;
      const prompt = String(event.prompt ?? '');
      if (!prompt.trim()) return;
      const text = await new Promise((resolve) => {
        const child = execFile(NODE, [SCRIPT], { timeout: WAIT_MS, windowsHide: true }, (error, stdout) => resolve(error ? '' : String(stdout).trim()));
        // The script may be gone before it reads its input (it failed, or the answer came from the first bytes): the broken pipe is an answer of "nothing", never an uncaught error in the host.
        child.stdin.on('error', () => resolve(''));
        child.stdin.end(JSON.stringify({ prompt }));
      });
      if (!text) return;
      return { message: { customType: 'memorygrid-recall', content: text, display: false } };
    } catch {
      return;
    }
  });
}
`;
}

/** The omp module of the usage kind: after a `read` of `skill://<name>` it writes one line to the usage log, through skill-usage.mjs. It returns nothing, so it never changes a result. */
export function ompUsageModule(hookPath) {
  const lib = pathToFileURL(path.join(path.dirname(hookPath), 'skill-usage.mjs')).href;
  return `// Written by "${KINDS.usage.ompMark}" (MemoryGrid). Remove it with "${KINDS.usage.ompRemove}".
// After the agent reads a skill (skill://<name>) it appends one line to the skill usage log: the name, ok or fail, the time. Nothing else is written.
// It never changes a tool result and never fails: any error means no line.
const LIB = ${JSON.stringify(lib)};

export default function (pi) {
  pi.on('tool_result', async (event) => {
    try {
      if (process.env.MG_SKILL_USAGE === 'off') return;
      const { skillOfOmpRead, appendUsage, usageLogFile } = await import(LIB);
      const skill = skillOfOmpRead(event.toolName, event.input);
      if (!skill) return;
      appendUsage(process.env.MG_SKILL_USAGE_FILE || usageLogFile(), { skill, status: event.isError ? 'fail' : 'ok', source: 'omp' });
    } catch {
      return;
    }
  });
}
`;
}

/** The omp module of the progress kind: the brief before the first prompt of the process, and one question when the main session is about to stop. The decisions are progress-hook.mjs's, the same as for Claude Code. */
export function ompProgressModule(nodePath, hookPath) {
  return `// Written by "${KINDS.progress.ompMark}" (MemoryGrid). Remove it with "${KINDS.progress.ompRemove}".
// Before the first prompt it hands the agent your progress brief; when the session is about to stop with files changed and no new line, it asks once for a line.
// It calls no model, and never delays or fails a session: any error, or no answer within a few seconds, means nothing is said.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const NODE = ${JSON.stringify(nodePath)};
const SCRIPT = ${JSON.stringify(hookPath)};
const WAIT_MS = 3500;
const SESSION = randomUUID();
let briefed = false;

const ask = (payload) => new Promise((resolve) => {
  const child = execFile(NODE, [SCRIPT], { timeout: WAIT_MS, windowsHide: true }, (error, stdout) => resolve(error ? '' : String(stdout).trim()));
  child.stdin.on('error', () => resolve(''));
  child.stdin.end(JSON.stringify({ session_id: SESSION, ...payload }));
});
const isSub = (ctx) => ctx?.agent?.kind === 'sub';

export default function (pi) {
  pi.on('before_agent_start', async (event, ctx) => {
    try {
      if (briefed || isSub(ctx) || event?.reason === 'revive') return;
      briefed = true;
      const text = await ask({ hook_event_name: 'SessionStart', source: 'startup', cwd: ctx?.cwd ?? process.cwd() });
      if (text) return { message: { customType: 'memorygrid-progress', content: text, display: true } };
    } catch {
      return;
    }
  });
  pi.on('session_stop', async (_event, ctx) => {
    try {
      if (isSub(ctx) || !pi.getActiveTools().some((name) => /mg_progress_add$/.test(name))) return;
      const answer = await ask({ hook_event_name: 'Stop', cwd: ctx?.cwd ?? process.cwd() });
      if (answer) return { continue: true, additionalContext: JSON.parse(answer).reason };
    } catch {
      return;
    }
  });
}
`;
}

const OMP_MODULE = {
  recall: ompModule,
  usage: (_nodePath, hookPath) => ompUsageModule(hookPath),
  progress: ompProgressModule,
};

/** Why the progress hook must not be added: a MemoryGrid checkout already installed its own, and two of them would say everything twice. Null when nothing covers it. */
function coveredBy({ host, kindName, buf, agentDir, env, home }) {
  if (kindName !== 'progress') return null;
  if (host === 'claude-code') return /work-hook\.mjs[^\n]*--brief/.test(buf?.toString('utf8') ?? '') ? 'the hook of a MemoryGrid checkout (work-hook.mjs --brief) already gives the progress brief: nothing to add' : null;
  const agent = agentDir || env.PI_CODING_AGENT_DIR || path.join(home, '.omp', 'agent');
  const theirs = [path.join(home, '.omp', 'extensions'), path.join(agent, 'extensions')].map((d) => path.join(d, 'memorygrid-progress-nudge.ts')).find((f) => fs.existsSync(f));
  return theirs ? `the extension of a MemoryGrid checkout (${theirs}) already does this: nothing to add` : null;
}

function ompPlan({ kind, kindName, action, file, buf, nodePath, hookPath, state }) {
  const wanted = OMP_MODULE[kindName](nodePath, hookPath);
  const text = buf === null ? null : buf.toString('utf8');
  const isOurs = text !== null && text.includes(`Written by "${kind.ompMark}"`);
  if (action === 'status') return { installed: isOurs, command: isOurs ? 'a hook module in omp\'s hooks/pre folder' : null, text, next: text, changed: false };
  if (action === 'add') {
    if (text === wanted) return { installed: true, text, next: text, changed: false, note: 'already installed: nothing to change' };
    if (text !== null && !isOurs) throw new Error(`${file} already exists and was not written by this tool; it was not touched`);
    return { installed: isOurs, text, next: wanted, changed: true };
  }
  if (!isOurs) return { installed: false, text, next: text, changed: false, note: 'not installed: nothing to remove' };
  if (state && state.file === file && state.original !== null && state.wrote_sha256 === sha(buf)) return { installed: true, text, next: fs.readFileSync(state.backup, 'utf8'), changed: true, restore: true };
  return { installed: true, text, next: null, changed: true };
}

// ---------------------------------------------------------------- shared

/**
 * What `add`, `remove` or `status` would do for a host, and, with `apply`, doing it.
 * @returns {{host, kind, action, file, exists, installed, changed, applied, diff: string[], backup: string|null, notes: string[], command: string|null}}
 */
export function runHook({ host, action, kind: kindName = 'recall', apply = false, env = process.env, home = os.homedir(), nodePath = process.execPath, hookPath, settings, agentDir }) {
  if (!HOST_NAMES.includes(host)) throw new Error(`the hooks are for ${HOST_NAMES.join(' and ')}, not "${host}"`);
  if (!Object.hasOwn(KINDS, kindName)) throw new Error(`--kind must be one of: ${KIND_NAMES.join(', ')}`);
  if (!['add', 'remove', 'status'].includes(action)) throw new Error(`usage: mg memory hook add|remove|status <host> [--kind=${KIND_NAMES.join('|')}] [--apply]`);
  const kind = KINDS[kindName];
  const script = hookPath ?? path.join(HERE, kind.script);
  const key = kind.stateKey(host);
  const file = host === 'claude-code' ? claudeFile({ settings, env, home }) : ompFile({ kind, agentDir, env, home });
  const buf = read(file);
  const state = loadState(key, env, home);
  const covered = action === 'add' ? coveredBy({ host, kindName, buf, agentDir, env, home }) : null;
  const now = buf?.toString('utf8') ?? null;
  const plan = covered ? { installed: true, text: now, next: now, changed: false, note: covered } : (host === 'claude-code' ? claudePlan : ompPlan)({ kind, kindName, action, file, buf, nodePath, hookPath: script, state });
  const notes = [];
  if (plan.note) notes.push(plan.note);
  const scriptThere = fs.existsSync(script);
  if (action === 'status' && plan.installed && state && !scriptThere) notes.push(`the hook script ${script} is not there any more, so the hook does nothing; run add again`);
  const result = { host, kind: kindName, action, file, exists: buf !== null, installed: plan.installed, changed: plan.changed, applied: false, diff: plan.changed ? diffLines(plan.text, plan.next) : [], backup: null, notes, command: plan.command ?? null };
  // An update of a hook this tool installed keeps the copy of the very first original; a fresh add (also after the hook was taken out by hand) takes a new copy of the file as it is now.
  const updating = action === 'add' && plan.installed && state?.file === file;
  if (action === 'add' && plan.changed) result.backup = updating ? state.backup : buf === null ? null : path.join(stateDir(env, home), 'backups', `${key}-${sha(buf).slice(0, 12)}`);
  if (!apply || !plan.changed || action === 'status') return result;

  if (action === 'add') {
    if (buf !== null && !updating) {
      fs.mkdirSync(path.dirname(result.backup), { recursive: true });
      fs.writeFileSync(result.backup, buf, { mode: 0o600 });
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    write(file, plan.next, buf === null ? 0o644 : fs.statSync(file).mode & 0o777);
    // The person changed the file between the first add and this update: the copy no longer holds what is theirs, so `remove` must take out only this hook and never put the copy back.
    const keepBackup = updating ? { backup: state.backup, original: state.original, edited: Boolean(state.edited) || state.wrote_sha256 !== (buf === null ? null : sha(buf)) } : { backup: result.backup, original: buf === null ? null : sha(buf) };
    fs.mkdirSync(stateDir(env, home), { recursive: true });
    fs.writeFileSync(stateFile(key, env, home), `${JSON.stringify({ file, ...keepBackup, wrote_sha256: sha(Buffer.from(plan.next)), installed_at: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  } else {
    if (plan.next === null) fs.rmSync(file, { force: true });
    else write(file, plan.next, fs.statSync(file).mode & 0o777);
    fs.rmSync(stateFile(key, env, home), { force: true });
  }
  result.applied = true;
  return result;
}

function write(file, text, mode) {
  const tmp = `${file}.mg-tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, { mode });
  fs.renameSync(tmp, file);
}

/** The result as a person reads it. */
export function hookLines(r) {
  const what = hookLabel(r.kind);
  const head = r.action === 'status'
    ? `${r.host}: the ${what} is ${r.installed ? 'installed' : 'not installed'} (${r.file}${r.exists ? '' : ', which does not exist yet'})`
    : r.changed
      ? `${r.host}: ${r.action === 'add' ? 'add' : 'remove'} the ${what} ${r.applied ? 'DONE' : 'NOT applied: nothing was written; add --apply to do it'}`
      : `${r.host}: ${r.notes[0] ?? 'nothing to change'}`;
  const out = [head];
  if (r.changed) {
    out.push(`file: ${r.file}${r.exists ? '' : '  (will be created)'}`);
    if (r.action === 'add') out.push(r.backup ? `a copy of the file as it is now is kept first: ${r.backup}` : r.exists ? 'a copy of the file is already kept from the first install' : 'there is no file yet, so there is nothing to copy');
    out.push('lines that change:', ...r.diff.map((l) => `  ${l}`));
  }
  for (const n of r.notes.slice(r.changed ? 0 : 1)) out.push(`note: ${n}`);
  return out;
}
