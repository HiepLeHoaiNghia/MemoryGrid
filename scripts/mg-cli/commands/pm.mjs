// plan: plans/261219-pm-preset/plan.md (Phase 2, T10)
// living-docs-exempt — command group of the pm feature group, documented in docs/features/pm/*/feature.md.
//
// mg pm digest [--project <p>] [--json] [--write]      the portfolio (or one project): health, flags with evidence, ranked attention list
// mg pm release <project> [--milestone <m>] [--json]   what is ready, in flight, at risk, plus a checklist
// mg pm refresh [--project <p>] [--local] [--if-stale 6h] [--json] [--quiet]   sync tickets (when reachable), rebuild derived/pm/ (only changed files)
// mg pm doc verify <file> | doc new <project> <slug> --title <t> --owner <o>   the business-document standard
// mg pm direction add <project> --source <s> --text <t> [--impact <i>] | direction list <project>   the BD direction log
import { parseArgs } from 'node:util';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { resolveTargetRoot } from '../lib/target-root.mjs';
import { dataRoot, loadRegistry } from '../lib/project-registry.mjs';
import { mapScope } from '../lib/scope-map.mjs';
import { buildDigest, healthImpact, renderDigestMarkdown, writeDigest } from '../../pm/digest.mjs';
import { buildRelease, renderReleaseMarkdown } from '../../pm/release.mjs';
import { refresh } from '../../pm/refresh.mjs';
import { reconcileFromBacklog } from '../../pm/reconcile.mjs';
import { verifyBusinessDoc, newBusinessDoc, addDirection, listDirections } from '../../pm/docs.mjs';
import { loadSettings, setLimit, LIMIT_KEYS } from '../../pm/settings.mjs';
import { loadWorkflows, resolveWorkflow, proposeWorkflow, saveWorkflow, diffWorkflows, workflowAt } from '../../pm/workflow.mjs';
import { scanStatuses, backlogPrefixes } from '../../pm/tickets.mjs';

const UNITS = { m: 60_000, h: 3_600_000, d: 86_400_000 };
export function parseDuration(s) {
  const m = /^(\d+)([mhd])$/.exec(String(s ?? '').trim());
  if (!m || Number(m[1]) < 1) throw new Error(`bad duration "${s}": use a number and m, h or d, for example 6h`);
  return Number(m[1]) * UNITS[m[2]];
}
const opts = (rest, options) => parseArgs({ args: rest, allowPositionals: true, options: { root: { type: 'string' }, json: { type: 'boolean' }, ...options } });
/** --root wins; otherwise the folder the project registry lives in (the repository, or the person's writable vault), the same one `mg source map` writes to. */
const rootOf = (values) => (values.root ? resolveTargetRoot({ rootFlag: values.root }) : dataRoot(process.env));
const out = (values, data, text) => console.log(values.json ? JSON.stringify(data, null, 2) : text.trimEnd());
const needs = (cond, usage) => { if (!cond) throw new Error(`usage: ${usage}`); };

const digest = async (rest) => {
  const { values } = opts(rest, { project: { type: 'string' }, write: { type: 'boolean' }, 'progress-quiet-days': { type: 'string' } });
  const root = rootOf(values);
  const d = buildDigest({ root, project: values.project ?? null, ...(values['progress-quiet-days'] ? { progressQuietDays: Number(values['progress-quiet-days']) } : {}) });
  if (values.write) {
    const w = writeDigest(root, d);
    console.error(`derived/pm: ${w.written.length} file(s) written, ${w.unchanged.length} unchanged`);
  }
  out(values, d, renderDigestMarkdown(d, { project: values.project ?? null }));
};

const release = async (rest) => {
  const { values, positionals } = opts(rest, { milestone: { type: 'string' }, since: { type: 'string' } });
  needs(positionals[0], 'mg pm release <project> [--milestone <name>] [--since <YYYY-MM-DD>] [--json]');
  const r = buildRelease({ root: rootOf(values), project: positionals[0], milestone: values.milestone ?? null, since: values.since ?? null });
  out(values, r, renderReleaseMarkdown(r));
};

const refreshCmd = async (rest) => {
  const { values } = opts(rest, { project: { type: 'string' }, local: { type: 'boolean' }, 'if-stale': { type: 'string' }, 'since-days': { type: 'string' }, quiet: { type: 'boolean' }, 'no-reconcile': { type: 'boolean' } });
  const r = await refresh({ root: rootOf(values), project: values.project ?? null, local: Boolean(values.local), ifStaleMs: values['if-stale'] ? parseDuration(values['if-stale']) : 0, reconcile: values['no-reconcile'] ? null : (a) => reconcileFromBacklog({ ...a, log: (m) => console.error(`  ${m}`) }), ...(values['since-days'] ? { sinceDays: Number(values['since-days']) } : {}) });
  if (values.quiet) return;
  const sync = r.synced.ok ? 'synced' : `sync skipped (${r.synced.skipped}${r.synced.reason ? `: ${r.synced.reason}` : ''})`;
  const rec = r.reconciled ? `; open tickets compared with Backlog: ${r.reconciled.checked}, ${r.reconciled.added} added, ${r.reconciled.changed} corrected${r.reconciled.unread ? `, ${r.reconciled.unread} not answered` : ''}` : '';
  out(values, r, `${r.skipped ? `skipped: ${r.skipped}` : `${sync}${rec}; ${r.written.length} file(s) written, ${r.unchanged.length} unchanged`}${r.notes.length ? `\n${r.notes.map((n) => `  - ${n}`).join('\n')}` : ''}`);
};

const doc = async (rest) => {
  const [action, ...more] = rest;
  const { values, positionals } = opts(more, { title: { type: 'string' }, owner: { type: 'string' } });
  if (action === 'verify') {
    needs(positionals[0], 'mg pm doc verify <file> [--json]');
    const root = rootOf(values);
    const here = path.resolve(positionals[0]);
    const file = existsSync(here) ? here : path.resolve(root, positionals[0]); // a person types a path from where they stand; an agent tool gives one relative to the vault
    const r = verifyBusinessDoc(readFileSync(file, 'utf8'), { root });
    out(values, r, `${r.ok ? 'PASS' : 'FAIL'}: ${r.errors.length} error(s), ${r.warnings.length} warning(s)\n${r.errors.map((e) => `  ERROR ${e.rule}: ${e.message}`).join('\n')}${r.warnings.length ? `\n${r.warnings.map((w) => `  warn  ${w.rule}: ${w.message}`).join('\n')}` : ''}`);
    if (!r.ok) process.exitCode = 1;
  } else if (action === 'new') {
    needs(positionals[0] && positionals[1] && values.title && values.owner, 'mg pm doc new <project> <slug> --title <text> --owner <name>');
    const r = newBusinessDoc({ root: rootOf(values), project: positionals[0], slug: positionals[1], title: values.title, owner: values.owner });
    out(values, r, `created ${r.path}\nfill every <...>, then: mg pm doc verify ${r.path}`);
  } else throw new Error('usage: mg pm doc verify <file> | mg pm doc new <project> <slug> --title <text> --owner <name>');
};

const direction = async (rest) => {
  const [action, ...more] = rest;
  const { values, positionals } = opts(more, { source: { type: 'string' }, text: { type: 'string' }, impact: { type: 'string' } });
  const root = rootOf(values);
  if (action === 'add') {
    needs(positionals[0] && values.source && values.text, 'mg pm direction add <project> --source <who or meeting> --text <direction> [--impact <what it touches>]');
    const id = addDirection({ root, project: positionals[0], source: values.source, text: values.text, impact: values.impact ?? '' });
    out(values, { id }, `added ${id} to projects/${positionals[0]}/direction.md`);
  } else if (action === 'list') {
    needs(positionals[0], 'mg pm direction list <project> [--json]');
    const list = listDirections(root, positionals[0]);
    out(values, list, list.length ? list.map((d) => `${d.id}  ${d.date}  [${d.status}] ${d.text}  (${d.source})`).join('\n') : `no direction logged for ${positionals[0]}`);
  } else throw new Error('usage: mg pm direction add <project> --source <s> --text <t> | mg pm direction list <project>');
};

const settingsCmd = async (rest) => {
  const [action, ...more] = rest;
  const { values, positionals } = opts(more, {});
  const root = rootOf(values);
  if (action === 'show') {
    const s = loadSettings(root);
    const shown = { file: s.file, declared: s.declared, limits: s.limits, problems: s.problems };
    out(values, shown, `${s.file}${existsSync(path.join(root, s.file)) ? '' : ' (not written yet: the defaults apply)'}\nlimits: ${Object.entries(s.limits).map(([k, v]) => `${k}=${v}`).join(', ')}${s.problems.length ? `\nproblems:\n${s.problems.map((p) => `  - ${p}`).join('\n')}` : ''}\nwhat a status means and how long a ticket may sit in a stage: mg pm workflow show`);
  } else if (action === 'set-limit') {
    needs(positionals[0] && positionals[1], `mg pm settings set-limit <${LIMIT_KEYS.join('|')}> <whole number>`);
    const s = setLimit(root, positionals[0], Number(positionals[1]));
    out(values, { limit: positionals[0], value: s.limits[positionals[0]] }, `${positionals[0]} is now ${s.limits[positionals[0]]}`);
  } else throw new Error('usage: mg pm settings show | set-limit <key> <number>');
};

/* The workflow: what each status means, how long a ticket may sit in a stage, when a project is green, amber or red. Proposed first (nothing written), saved as a version. */
const MAX_WORKFLOW_BYTES = 50_000;
const readWorkflowArg = (values) => {
  const raw = values['workflow-json'] ?? (values.file ? readFileSync(path.resolve(values.file), 'utf8') : null);
  if (raw === null) throw new Error('give the workflow with --workflow-json <json> or --file <path>');
  if (raw.length > MAX_WORKFLOW_BYTES) throw new Error(`the workflow is larger than ${MAX_WORKFLOW_BYTES} characters`);
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`the workflow is not valid JSON: ${err.message.slice(0, 80)}`);
  }
};
const prefixesFor = (root, project) => {
  if (!project) return backlogPrefixes(root);
  const reg = loadRegistry(root);
  return (reg.ok ? reg.projects.find((p) => p.project === project)?.sources.backlog ?? [] : []).map((k) => String(k).toUpperCase());
};
const workflowCmd = async (rest) => {
  const [action, ...more] = rest;
  const { values } = opts(more, { project: { type: 'string' }, 'workflow-json': { type: 'string' }, file: { type: 'string' }, note: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, version: { type: 'string' } });
  const root = rootOf(values);
  const project = values.project ?? null;
  const store = loadWorkflows(root);
  const num = (v, name) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a version number (1 is the built-in default)`); return n; };
  const stateOf = (n) => { const s = workflowAt(store, n); if (!s) throw new Error(`there is no version ${n} (versions: 1 to ${store.version})`); return s; };
  const asStore = (state) => ({ state: { default: state.default, projects: state.projects ?? {} } });
  const line = (d) => `${d.what} ${d.stage ?? ''} ${d.field ?? ''} ${d.from !== undefined ? `${JSON.stringify(d.from)} -> ${JSON.stringify(d.to)}` : ''}`.replace(/ +/g, ' ').trim();
  if (action === 'show') {
    const version = values.version ? num(values.version, '--version') : store.version;
    const state = stateOf(version);
    const wf = resolveWorkflow(asStore(state), project);
    out(values, { version, scope: project ?? 'default', workflow: wf, projects: Object.keys(state.projects ?? {}), problems: store.problems }, `workflow version ${version} (${project ?? 'default'}${Object.keys(state.projects ?? {}).length ? `; overrides: ${Object.keys(state.projects).join(', ')}` : ''})\n${wf.stages.map((s, i) => `  ${i + 1}. ${s.name} [${s.kind}${s.env ? `, ${s.env}` : ''}${s.maxDays ? `, ${s.maxDays} days` : ''}]: ${s.statuses.join(', ')}`).join('\n')}\nignored status names: ${(wf.ignoreStatuses ?? []).join(', ') || 'none'}\nhealth: red from ${wf.health.redPct}% of live tickets late, amber from ${wf.health.amberPct}%${store.problems.length ? `\nproblems:\n${store.problems.map((p) => `  - ${p}`).join('\n')}` : ''}`);
  } else if (action === 'propose') {
    const workflow = readWorkflowArg(values);
    const r = proposeWorkflow(root, { project, workflow, statuses: scanStatuses(root, prefixesFor(root, project)) });
    if (r.ok) r.healthImpact = healthImpact({ root, project, workflow });
    const impact = (r.healthImpact ?? []).map((x) => `  health ${x.project}: ${x.before.health} ${x.before.latePct}% (${x.before.late} of ${x.before.live}) -> ${x.after.health} ${x.after.latePct}% (${x.after.late} of ${x.after.live})`);
    out(values, r, `${r.ok ? 'OK, nothing was saved' : 'NOT OK'} (would be version ${r.wouldBeVersion})\n${r.blockers.map((b) => `  BLOCKER ${b}`).join('\n')}${r.notes.length ? `\n${r.notes.map((n) => `  note: ${n}`).join('\n')}` : ''}${r.diff.length ? `\n${r.diff.map((d) => `  change: ${line(d)}`).join('\n')}` : ''}${impact.length ? `\n${impact.join('\n')}` : ''}`);
    if (!r.ok) process.exitCode = 1;
  } else if (action === 'save') {
    const workflow = readWorkflowArg(values);
    const r = saveWorkflow(root, { project, workflow, note: values.note ?? '' });
    out(values, r, `saved as version ${r.version} (${r.scope})`);
  } else if (action === 'diff') {
    const to = values.to ? num(values.to, '--to') : store.version;
    const from = values.from ? num(values.from, '--from') : Math.max(1, to - 1);
    const changes = diffWorkflows(resolveWorkflow(asStore(stateOf(from)), project), resolveWorkflow(asStore(stateOf(to)), project));
    out(values, { from, to, scope: project ?? 'default', changes }, `version ${from} -> ${to} (${project ?? 'default'}): ${changes.length ? '' : 'no change'}\n${changes.map((d) => `  ${line(d)}`).join('\n')}`);
  } else if (action === 'history') {
    const versions = [{ version: 1, savedAt: null, note: 'built-in default', scope: 'default' }, ...store.versions.map((v) => ({ version: v.version, savedAt: v.savedAt, note: v.note, scope: v.scope }))];
    out(values, { versions }, versions.map((v) => `  ${v.version}  ${v.savedAt ?? ''}  [${v.scope}]  ${v.note}`).join('\n'));
  } else throw new Error('usage: mg pm workflow show [--project p] [--version n] | propose|save --workflow-json <json> [--project p] [--note <why>] | diff [--from n] [--to n] [--project p] | history');
};

const project = async (rest) => {
  const [action, ...more] = rest;
  const { values, positionals } = opts(more, { remove: { type: 'boolean' } });
  const usage = 'mg pm project declare <project> <backlog|github> <ticket key or owner/repo> [--remove] [--json]';
  if (action !== 'declare') throw new Error(`usage: ${usage}`);
  needs(positionals[0] && positionals[1] && positionals[2], usage);
  const [name, source, scope] = positionals;
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) throw new Error('project name must be lower-case letters, digits and hyphens');
  const r = mapScope(rootOf(values), { source, scope, project: name, action: values.remove ? 'unassign' : 'assign', create: !values.remove });
  out(values, { ok: true, changed: r.changed, project: name, source, scope, ...(r.projectAdded || r.created ? { newProject: true } : {}) }, r.changed ? `${scope} (${source}) ${values.remove ? 'taken out of' : 'put under'} ${name}${r.projectAdded || r.created ? ' (a new project)' : ''}` : `${scope} (${source}) was already ${values.remove ? 'not under' : 'under'} ${name}: nothing changed`);
};

const COMMANDS = { digest, release, refresh: refreshCmd, doc, direction, settings: settingsCmd, workflow: workflowCmd, project };

export async function runPmCommand(sub, rest = []) {
  const fn = Object.hasOwn(COMMANDS, sub) ? COMMANDS[sub] : null;
  if (!fn) throw new Error(`unknown "mg pm" subcommand: ${sub} (${Object.keys(COMMANDS).join(', ')})`);
  await fn(rest);
}

export const PM_SUBCOMMANDS = Object.keys(COMMANDS);
