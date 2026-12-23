// plan: plans/261220-pm-workflow/plan.md (Phase 1)
// living-docs-exempt — module of the pm-workflow feature, documented in docs/features/pm/pm-workflow/feature.md.
//
// The workflow of a team: the stages a ticket goes through (Open, In Progress, In Review, Resolved = done on the dev server, Ready to deploy STG = on staging, Ready to
// deploy PRD = ready for production, Closed...), the Backlog status names that belong to each, what the stage means (dev, stg, prod), how long a ticket may sit there, and
// the percentages that turn "how many tickets are late" into green, amber or red. Nothing about a team is built into the rules of the digest: they read THIS.
// plan-exempt — comment wording only, plans/261223-pm-preset-skills/plan.md (no project names in exported files).
// It is declared like a team and a workflow: the PM says it, an agent PROPOSES it (a check that writes nothing: blockers, notes, what changes),
// the PM approves, and it is SAVED as a numbered version that can be compared with the one before. Backlog is never written: only ticket files in the vault are read.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const WORKFLOW_FILE = path.join('projects', '00-pm-workflow.json');
export const KINDS = ['todo', 'active', 'waiting', 'paused', 'dev-done', 'staged', 'prod-ready', 'closed', 'cancelled'];
/** What the digest calls the class of a ticket, by the kind of its stage. */
export const KIND_CLASS = { todo: 'todo', active: 'active', waiting: 'waiting', paused: 'paused', 'dev-done': 'resolved', staged: 'staged', 'prod-ready': 'release-ready', closed: 'closed', cancelled: 'cancelled' };
const ENVS = ['dev', 'stg', 'prod'];
const FORGETTABLE = new Set(['dev-done', 'staged', 'prod-ready']);
export const DEFAULT_FORGET_DAYS = 45;
/** The same limit for a stage nobody has started yet: an open ticket without a due date that nobody touched for this long is an old idea, not live work. */
export const DEFAULT_DORMANT_DAYS = 180;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const NAME_MAX = 60;
const okText = (s, max = NAME_MAX) => typeof s === 'string' && s.trim().length > 0 && s.length <= max && !/[\u0000-\u001f\u007f]/.test(s);

/** A project with fewer live tickets than this is never red from the percentage alone: 2 late of 8 is 25% and still no reason to ring the alarm. The PM can change it in `health.minLive`. */
export const DEFAULT_MIN_LIVE = 15;
export const DEFAULT_WORKFLOW = {
  stages: [
    { id: 'todo', name: 'Chưa làm', statuses: ['Open'], kind: 'todo', env: null, maxDays: null, owner: 'dev' },
    { id: 'in-progress', name: 'Đang làm', statuses: ['In Progress'], kind: 'active', env: 'dev', maxDays: 7, owner: 'dev' },
    { id: 'waiting-review', name: 'Chờ review', statuses: ['In Review', 'Review'], kind: 'waiting', env: 'dev', maxDays: 14, owner: 'reviewer' },
    { id: 'paused', name: 'Tạm dừng', statuses: ['Pending'], kind: 'paused', env: null, maxDays: null, owner: null },
    // After the developer: how long a ticket may wait for QC, for staging tests or for a release slot is the team's own rule, so no limit is built in; the PM sets it (pm_workflow_propose).
    { id: 'resolved', name: 'Dev xong (server dev)', statuses: ['Resolved'], kind: 'dev-done', env: 'dev', maxDays: null, forgetAfterDays: 45, owner: 'qc' },
    { id: 'stg', name: 'Đã deploy STG', statuses: ['Ready to deploy STG'], kind: 'staged', env: 'stg', maxDays: null, forgetAfterDays: 45, owner: 'qc' },
    { id: 'uat', name: 'UAT', statuses: ['UAT'], kind: 'staged', env: 'stg', maxDays: null, forgetAfterDays: 45, owner: 'qc' },
    { id: 'prod-ready', name: 'Sẵn sàng lên PROD', statuses: ['Ready to deploy PRD'], kind: 'prod-ready', env: 'prod', maxDays: null, forgetAfterDays: 45, owner: 'deploy' },
    { id: 'closed', name: 'Đã đóng', statuses: ['Closed'], kind: 'closed', env: null, maxDays: null, owner: null },
    { id: 'cancelled', name: 'Đã huỷ', statuses: ['Cancelled'], kind: 'cancelled', env: null, maxDays: null, owner: null },
  ],
  ignoreStatuses: [],
  health: { redPct: 20, amberPct: 5, minLive: DEFAULT_MIN_LIVE },
};

const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

/** `{ ok, blockers, notes }`. A blocker stops a save; the workflow of a project may leave `health` and `ignoreStatuses` out (they are inherited). */
export function validateWorkflow(w, { partial = false } = {}) {
  const blockers = [];
  const notes = [];
  if (w === null || typeof w !== 'object' || Array.isArray(w)) return { ok: false, blockers: ['a workflow is an object with stages'], notes };
  if (!Array.isArray(w.stages) || w.stages.length === 0) blockers.push('a workflow needs at least one stage');
  const ids = new Set();
  const owner = new Map();
  for (const [i, s] of (Array.isArray(w.stages) ? w.stages : []).entries()) {
    const at = `stage ${i + 1}${s && typeof s.id === 'string' ? ` (${s.id})` : ''}`;
    if (s === null || typeof s !== 'object') { blockers.push(`${at} is not an object`); continue; }
    if (typeof s.id !== 'string' || !ID_RE.test(s.id)) blockers.push(`${at}: id must be lower-case letters, digits and hyphens`);
    else if (ids.has(s.id)) blockers.push(`stage id "${s.id}" is used twice`);
    else ids.add(s.id);
    if (!okText(s.name)) blockers.push(`${at}: name is required, at most ${NAME_MAX} characters`);
    if (!KINDS.includes(s.kind)) blockers.push(`${at}: kind must be one of: ${KINDS.join(', ')}`);
    if (s.env !== undefined && s.env !== null && s.env !== '' && !ENVS.includes(s.env)) blockers.push(`${at}: env must be dev, stg, prod or empty`);
    if (s.maxDays !== undefined && s.maxDays !== null && !intIn(s.maxDays, 1, 365)) blockers.push(`${at}: maxDays must be a whole number between 1 and 365`);
    if (s.forgetAfterDays !== undefined && s.forgetAfterDays !== null) {
      if (!intIn(s.forgetAfterDays, 1, 3650)) blockers.push(`${at}: forgetAfterDays must be a whole number between 1 and 3650`);
      else if (intIn(s.maxDays, 1, 365) && s.forgetAfterDays <= s.maxDays) blockers.push(`${at}: forgetAfterDays must be larger than maxDays`);
    }
    if (s.owner !== undefined && s.owner !== null && !okText(s.owner, 40)) blockers.push(`${at}: owner is a short text`);
    if (!Array.isArray(s.statuses) || s.statuses.length === 0) { blockers.push(`${at} has no status name`); continue; }
    for (const name of s.statuses) {
      if (!okText(name)) { blockers.push(`${at}: a status name is a text of at most ${NAME_MAX} characters`); continue; }
      if (owner.has(name) && owner.get(name) !== s.id) blockers.push(`"${name}" is in two stages (${owner.get(name)} and ${s.id})`);
      else owner.set(name, s.id);
    }
  }
  if (w.ignoreStatuses !== undefined && (!Array.isArray(w.ignoreStatuses) || !w.ignoreStatuses.every((n) => okText(n)))) blockers.push('ignoreStatuses is a list of status names');
  else for (const n of w.ignoreStatuses ?? []) if (owner.has(n)) blockers.push(`"${n}" is both ignored and in stage ${owner.get(n)}`);
  if (w.health === undefined && partial) { /* inherited */ } else if (w.health === null || typeof w.health !== 'object') blockers.push('health needs redPct and amberPct');
  else {
    const { redPct, amberPct } = w.health;
    if (typeof redPct !== 'number' || !(redPct >= 1 && redPct <= 100)) blockers.push('redPct must be a number between 1 and 100');
    else if (typeof amberPct !== 'number' || !(amberPct >= 0 && amberPct <= 100)) blockers.push('amberPct must be a number between 0 and 100');
    else if (amberPct >= redPct) blockers.push('amberPct must be lower than redPct');
    if (w.health.minLive !== undefined && !intIn(w.health.minLive, 0, 1000)) blockers.push('minLive must be a whole number between 0 and 1000');
  }
  if (Array.isArray(w.stages) && w.stages.length && !w.stages.some((s) => s?.kind === 'closed')) notes.push('no stage of kind "closed": finished tickets will count as live work');
  return { ok: blockers.length === 0, blockers, notes };
}

/** The lookups the digest uses. `stageOf(name)` is null for a name no stage holds. */
export function compileWorkflow(w) {
  const byStatus = new Map();
  for (const s of w.stages) for (const name of s.statuses) byStatus.set(name, s);
  return { stages: w.stages, ignore: new Set(w.ignoreStatuses ?? []), health: w.health, stageOf: (name) => byStatus.get(name) ?? null };
}

const readStore = (root) => {
  const file = path.join(root, WORKFLOW_FILE);
  if (!existsSync(file)) return { missing: true };
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (!data || !Array.isArray(data.versions)) return { problem: `${WORKFLOW_FILE}: no "versions" list` };
    return { data };
  } catch (err) {
    return { problem: `${WORKFLOW_FILE} is not valid JSON (${String(err.message).slice(0, 60)})` };
  }
};

/** `{ version, versions, state: { default, projects }, problems, file }`. A missing file is the built-in default (version 1); a broken one is the default plus a problem. Never throws. */
export function loadWorkflows(root) {
  const fallback = (problems = []) => ({ version: 1, versions: [], state: { default: DEFAULT_WORKFLOW, projects: {} }, problems, file: WORKFLOW_FILE });
  const r = readStore(root);
  if (r.missing) return fallback();
  if (r.problem) return { ...fallback([`${r.problem}: the built-in workflow applies until it is fixed`]), broken: true };
  const versions = r.data.versions;
  const last = versions[versions.length - 1];
  const problems = [];
  if (!last?.state?.default || !validateWorkflow(last.state.default).ok) return { ...fallback([`${WORKFLOW_FILE}: the last version is not a valid workflow: the built-in workflow applies`]), broken: true };
  const projects = {};
  for (const [name, w] of Object.entries(last.state.projects ?? {})) {
    if (validateWorkflow(w, { partial: true }).ok) projects[name] = w;
    else problems.push(`${WORKFLOW_FILE}: the workflow of ${name} is invalid and is ignored`);
  }
  return { version: last.version, versions, state: { default: last.state.default, projects }, problems, file: WORKFLOW_FILE };
}

/** The workflow that applies to a project: its own stages when it declared some, else the default; health and ignored names are inherited when it gives none. */
export function resolveWorkflow(store, project) {
  const base = store.state.default;
  const own = project ? store.state.projects[project] : null;
  if (!own) return base;
  return { stages: own.stages, ignoreStatuses: own.ignoreStatuses ?? base.ignoreStatuses, health: own.health ?? base.health };
}

/** The state (`{ default, projects }`) a numbered version held; version 1 is the built-in default. Null for a number that was never saved. */
export function workflowAt(store, version) {
  if (version === 1) return { default: DEFAULT_WORKFLOW, projects: {} };
  return store.versions.find((v) => v.version === version)?.state ?? null;
}

const SHOWN = ['name', 'statuses', 'kind', 'env', 'maxDays', 'forgetAfterDays', 'owner'];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** What changes from workflow `a` to workflow `b`, as a list. Empty when they are the same. */
export function diffWorkflows(a, b) {
  const out = [];
  const A = new Map(a.stages.map((s) => [s.id, s]));
  const B = new Map(b.stages.map((s) => [s.id, s]));
  for (const [id] of A) if (!B.has(id)) out.push({ what: 'stage removed', stage: id });
  for (const [id, s] of B) {
    if (!A.has(id)) { out.push({ what: 'stage added', stage: id, to: s.statuses }); continue; }
    for (const f of SHOWN) if (!same(A.get(id)[f], s[f])) out.push({ what: 'stage changed', stage: id, field: f, from: A.get(id)[f] ?? null, to: s[f] ?? null });
  }
  if (!same(a.stages.map((s) => s.id), b.stages.map((s) => s.id)) && out.every((d) => d.what !== 'stage added' && d.what !== 'stage removed')) out.push({ what: 'order changed', from: a.stages.map((s) => s.id), to: b.stages.map((s) => s.id) });
  if (!same(a.health, b.health)) out.push({ what: 'health changed', from: a.health ?? null, to: b.health ?? null });
  if (!same(a.ignoreStatuses, b.ignoreStatuses)) out.push({ what: 'ignored statuses changed', from: a.ignoreStatuses ?? [], to: b.ignoreStatuses ?? [] });
  return out;
}

const scopeOf = (project) => {
  if (project !== null && project !== undefined && !PROJECT_RE.test(String(project))) throw new Error(`project must be lower-case letters, digits and hyphens, not "${String(project).slice(0, 30)}"`);
  return project ?? null;
};

/**
 * The check that comes before a save. Writes nothing. `statuses` is what the data uses (`[{ status, tickets, examples }]`): a name that no stage holds is a note, because the PM
 * should say what it means before a digest has to guess.
 */
export function proposeWorkflow(root, { project = null, workflow, statuses = [] }) {
  const scope = scopeOf(project);
  const v = validateWorkflow(workflow, { partial: scope !== null });
  const store = loadWorkflows(root);
  const notes = [...v.notes, ...store.problems];
  let diff = [];
  if (v.ok) {
    const full = scope ? resolveWorkflow({ state: { default: store.state.default, projects: { [scope]: workflow } } }, scope) : workflow;
    const lookup = compileWorkflow(full);
    for (const u of statuses) {
      if (!lookup.stageOf(u.status) && !lookup.ignore.has(u.status)) notes.push(`"${u.status}" is used by ${u.tickets} ticket(s)${u.examples?.length ? ` (for example ${u.examples.join(', ')})` : ''} and no stage holds it: say what it means`);
    }
    diff = diffWorkflows(resolveWorkflow(store, scope), full);
  }
  return { ok: v.ok, scope, blockers: v.blockers, notes, diff, wouldBeVersion: store.version + 1 };
}

/** Saves one workflow (the default, or an override for `project`) as the next version. Throws on a blocker, a missing note or a broken file; writes nothing then. */
export function saveWorkflow(root, { project = null, workflow, note, now = new Date() }) {
  const scope = scopeOf(project);
  if (!okText(note, 200)) throw new Error('a save needs a note (at most 200 characters) saying why: it is what the next person reads in the history');
  const v = validateWorkflow(workflow, { partial: scope !== null });
  if (!v.ok) throw new Error(v.blockers.join('; '));
  const raw = readStore(root);
  if (raw.problem) throw new Error(`${raw.problem}; nothing was changed`);
  const store = loadWorkflows(root);
  const state = { default: store.state.default, projects: { ...store.state.projects } };
  if (scope) state.projects[scope] = workflow;
  else state.default = workflow;
  const version = store.version + 1;
  const versions = [...store.versions, { version, savedAt: now.toISOString(), note: note.trim(), scope: scope ?? 'default', state }];
  const file = path.join(root, WORKFLOW_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ versions }, null, 2)}\n`);
  return { version, scope: scope ?? 'default' };
}
