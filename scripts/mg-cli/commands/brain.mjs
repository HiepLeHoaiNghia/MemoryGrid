// plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 4, approved: APPROVE: build ms-261203-brain-presets)
// living-docs-exempt — mg-cli entry point; behaviour is in docs/features/memory/brain-presets/feature.md.
//
// mg brain status [--json]
// mg brain preset list [--json]
// mg brain deny-names [--set-file <file>] [--json]   the names an export must never carry (one per line); with --set-file the list is replaced by the lines of that file
// mg brain preset add <id>... [--apply]        without --apply it only shows what would change and writes nothing
// mg brain preset remove <id>... [--apply]
// mg brain preset export <id> --to <folder> [--deny-file <file>] [--allow-empty-deny]
// mg brain preset import <folder> [--apply] [--replace] [--digest <hex>] [--json]    read a folder somebody shared; without --apply it only says what would be added and writes nothing
// mg brain preset import-undo [--apply] [--json]   put back exactly what the latest import replaced and remove what it added
// mg brain undo [--apply]                      puts back the state the latest change replaced
// All take --root=<repository> and --home=<folder>. It records which presets are loaded, and links the skills of the features that are on into the skill folders of the agents installed under
// that home (scripts/brain/skill-links.mjs; plan-exempt — plans/261223-public-pm-ready/plan.md, Phase 2). It does not install hooks or commands.
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadCatalog, REPO_ROOT } from '../../brain/catalog.mjs';
import { resolveBrain } from '../../brain/resolver.mjs';
import { readState, planChange, applyChange, lastEntry, undoLast, stateFile } from '../../brain/state.mjs';
import { exportPreset } from '../../brain/export-preset.mjs';
import { planImport, applyImport, undoImport } from '../../brain/import-preset.mjs';
import fs from 'node:fs';
import { loadDenyNames, listDenyNames, saveDenyNames, DEFAULT_DENY_FILE } from '../../brain/leak-gate.mjs';
import { skillPlanFor, applySkillLinks } from '../../brain/skill-links.mjs';

const OPTIONS = { json: { type: 'boolean' }, apply: { type: 'boolean' }, root: { type: 'string' }, home: { type: 'string' }, to: { type: 'string' }, 'deny-file': { type: 'string' }, 'set-file': { type: 'string' }, 'allow-empty-deny': { type: 'boolean' }, replace: { type: 'boolean' }, digest: { type: 'string' } };
const ctx = (values) => ({ root: values.root ? path.resolve(values.root) : REPO_ROOT, home: values.home ? path.resolve(values.home) : os.homedir() });

function status(_pos, values) {
  const { root, home } = ctx(values);
  const catalog = loadCatalog({ root, home });
  const state = readState(home);
  if (state.error) throw new Error(state.error);
  const brain = resolveBrain({ features: catalog.features, presets: catalog.presets, loaded: state.presets, enable: state.features });
  if (!brain.ok) throw new Error(`the brain does not resolve: ${brain.errors.join('; ')}`);
  const out = { loaded: state.presets, enabled: state.features, core: brain.coreIds, features: brain.order, count: brain.order.length, stateFile: state.exists ? stateFile(home) : null };
  if (values.json) return console.log(JSON.stringify(out, null, 2));
  console.log(`${out.count} feature(s) on: ${out.core.length} core + ${out.count - out.core.length} from ${state.presets.length ? state.presets.join(', ') : 'no preset'}${state.features.length ? ` and ${state.features.join(', ')}` : ''}`);
  console.log(state.exists ? `state: ${stateFile(home)}` : 'state: none yet (only the core is on)');
}

/** The link changes that go with a state. CLAUDE_CONFIG_DIR belongs to the real home, so it is not read when --home names another one. */
const linksFor = (values, state, { grow = true } = {}) => skillPlanFor({ ...ctx(values), state, grow, claudeDir: values.home ? undefined : process.env.CLAUDE_CONFIG_DIR || undefined });

function printLinks(links, applied) {
  if (links.add.length) console.log(`  ${applied ? 'linked' : 'would link'} skill(s): ${links.add.map((x) => x.dest).join(', ')}`);
  if (links.remove.length) console.log(`  ${applied ? 'took out' : 'would take out'} skill link(s): ${links.remove.join(', ')}`);
  if (links.skipped.length) console.log(`  left as they are (something of yours has that name): ${links.skipped.join(', ')}`);
  if (links.clashes.length) console.log(`  skill(s) of an imported feature not linked, because the engine has one with that name: ${links.clashes.join(', ')}`);
}

function printPlan(op, ids, plan, links, applied) {
  console.log(`${applied ? 'Done' : 'Would'} ${op} ${ids.join(', ')}: +${plan.added.length} feature(s), -${plan.removed.length}, ${plan.after.length} on in total`);
  if (plan.added.length) console.log(`  on: ${plan.added.join(', ')}`);
  if (plan.removed.length) console.log(`  off: ${plan.removed.join(', ')}`);
  printLinks(links, applied);
  const linked = new Set(links.linked);
  const n = { ...plan.notInstalled, skills: plan.notInstalled.skills.filter((s) => !linked.has(s)) };
  const parts = ['hooks', 'skills', 'commands'].filter((k) => n[k].length).map((k) => `${k}: ${n[k].join(', ')}`);
  if (parts.length) console.log(`  named by these features but not installed by this command: ${parts.join('; ')}`);
  if (!applied) console.log('Nothing written: it needs --apply.');
}

function change(op) {
  return (ids, values) => {
    if (ids.length === 0) throw new Error(`usage: mg brain preset ${op} <id>... [--apply]`);
    const { root, home } = ctx(values);
    const catalog = loadCatalog({ root, home });
    const state = readState(home);
    const plan = planChange({ state, op, ids, features: catalog.features, presets: catalog.presets });
    if (!plan.ok) throw new Error(plan.errors.join('; '));
    const links = linksFor(values, plan.nextState, { grow: op === 'add' });
    if (values.apply) {
      applyChange(home, plan, { op, ids });
      applySkillLinks(home, links);
    }
    if (values.json) return console.log(JSON.stringify({ applied: Boolean(values.apply), op, ids, added: plan.added, removed: plan.removed, notInstalled: plan.notInstalled, skillLinks: { add: links.add.map((x) => x.dest), remove: links.remove, skipped: links.skipped, clashes: links.clashes } }, null, 2));
    printPlan(op, ids, plan, links, Boolean(values.apply));
  };
}

function listPresets(_ids, values) {
  const { root, home } = ctx(values);
  const catalog = loadCatalog({ root, home });
  const state = readState(home);
  const rows = catalog.presets.map((p) => {
    const r = resolveBrain({ features: catalog.features, presets: catalog.presets, loaded: [p.id] });
    return { id: p.id, name: p.name, loaded: state.presets.includes(p.id), features: r.ok ? r.order.length : null, extends: p.extends };
  });
  if (values.json) return console.log(JSON.stringify({ schema: 1, presets: rows }, null, 2)); // an object, never a bare array: the app's server only passes an object through
  for (const r of rows) console.log(`${r.loaded ? '*' : ' '} ${r.id.padEnd(18)} ${String(r.features ?? '?').padStart(4)} features  ${r.name}${r.extends.length ? `  (extends ${r.extends.join(', ')})` : ''}`);
  console.log('* = loaded');
}

function exportCmd([id], values) {
  if (!id || !values.to) throw new Error('usage: mg brain preset export <id> --to <folder> [--deny-file <file>] [--allow-empty-deny]');
  const { root, home } = ctx(values);
  const catalog = loadCatalog({ root, home });
  const denyNames = loadDenyNames(values['deny-file'] ? path.resolve(values['deny-file']) : DEFAULT_DENY_FILE);
  const r = exportPreset({ catalog, presetId: id, dest: path.resolve(values.to), home, denyNames, allowEmptyDeny: Boolean(values['allow-empty-deny']) });
  if (!r.ok) throw new Error(r.refused);
  if (values.json) return console.log(JSON.stringify({ shipped: r.shipped, notShipped: r.notShipped }, null, 2));
  console.log(`exported ${r.shipped.length} file(s) to ${path.resolve(values.to)}; ${r.notShipped.length} feature(s) have only a description (see NOT-SHIPPED.md)`);
}

function importCmd([folder], values) {
  if (!folder) throw new Error('usage: mg brain preset import <folder> [--apply] [--replace] [--digest <hex>] [--json]');
  const { root, home } = ctx(values);
  const catalog = loadCatalog({ root, home });
  if (values.apply) {
    const done = applyImport({ folder: path.resolve(folder), catalog, home, replace: Boolean(values.replace), expectDigest: values.digest });
    if (values.json) return console.log(JSON.stringify({ applied: true, preset: done.preset, features: done.features, notInstalled: done.notInstalled }, null, 2));
    console.log(`Imported preset "${done.preset.id}" (${done.preset.name}) with ${done.features.length} feature(s) of its own. Load it with: mg brain preset add ${done.preset.id} --apply\nUndo: mg brain preset import-undo --apply`);
    const n = done.notInstalled;
    const parts = ['hooks', 'skills', 'commands'].filter((k) => n[k].length).map((k) => `${k}: ${n[k].join(', ')}`);
    if (parts.length) console.log(`Named by these features but not installed (an import never installs anything): ${parts.join('; ')}`);
    return;
  }
  const plan = planImport({ folder: path.resolve(folder), catalog, home, replace: Boolean(values.replace) });
  if (values.json) return console.log(JSON.stringify({ applied: false, ok: plan.ok, refused: plan.refused, preset: plan.preset, features: plan.features, replaces: plan.replaces, notInstalled: plan.notInstalled, digest: plan.digest }, null, 2));
  if (!plan.ok) throw new Error(`cannot import ${folder}:\n  - ${plan.refused.join('\n  - ')}`);
  console.log(`Would import preset "${plan.preset.id}" (${plan.preset.name}) with ${plan.features.length} feature(s) of its own: ${plan.features.map((f) => f.id).join(', ') || 'none'}`);
  if (plan.replaces.length) console.log(`  replaces: ${plan.replaces.join(', ')}`);
  const n = plan.notInstalled;
  const parts = ['hooks', 'skills', 'commands'].filter((k) => n[k].length).map((k) => `${k}: ${n[k].join(', ')}`);
  if (parts.length) console.log(`  named but not installed (an import never installs anything): ${parts.join('; ')}`);
  console.log('Nothing written: it needs --apply.');
}

/** Undoing an import that is loaded takes its preset off too, else the brain would name a preset that is gone. An import that replaced an older one of the same id puts that one back, and it stays loaded. */
function importUndoCmd(_ids, values) {
  const { root, home } = ctx(values);
  const { preset: id, nothing } = undoImport({ home, apply: false });
  const state = readState(home);
  const known = () => loadCatalog({ root, home });
  const isLoaded = !nothing && state.presets.includes(id);
  const before = isLoaded ? known() : null;
  const off = isLoaded ? planChange({ state, op: 'remove', ids: [id], features: before.features, presets: before.presets }) : null;
  const r = undoImport({ home, apply: Boolean(values.apply) });
  if (values.apply && !r.nothing) {
    if (off?.ok && !known().presets.some((p) => p.id === id)) applyChange(home, off, { op: 'remove', ids: [id] });
    applySkillLinks(home, linksFor(values, readState(home), { grow: false }));
  }
  if (values.json) return console.log(JSON.stringify(r, null, 2));
  if (r.nothing) throw new Error(r.nothing);
  if (!values.apply) return console.log(`Would undo the import of "${r.preset}" (${r.at}): remove ${r.wouldRemove} file(s), put back ${r.wouldRestore}.${isLoaded && r.wouldRestore === 0 ? '\nIt is loaded, so it is also taken off.' : ''}\nNothing written: it needs --apply.`);
  console.log(`Undid the import of "${r.preset}": removed ${r.removed} file(s), put back ${r.restored}.`);
}

const PRESET = { list: listPresets, add: change('add'), remove: change('remove'), export: exportCmd, import: importCmd, 'import-undo': importUndoCmd };

function preset(pos, values) {
  const [verb, ...ids] = pos;
  const fn = Object.hasOwn(PRESET, verb ?? '') ? PRESET[verb] : null;
  if (!fn) throw new Error(`unknown "mg brain preset" subcommand: ${verb} (known: ${Object.keys(PRESET).join(', ')})`);
  fn(ids, values);
}

function undo(_pos, values) {
  const { home } = ctx(values);
  const last = lastEntry(home);
  if (!last) throw new Error('nothing to undo: no change has been applied');
  const text = last.entry.before === null ? 'no state file' : 'the previous state';
  const summary = { n: last.entry.n, op: last.entry.op, ids: last.entry.ids, ts: last.entry.ts, backTo: last.entry.before === null ? 'none' : 'previous' };
  if (!values.apply) return console.log(values.json ? JSON.stringify({ applied: false, ...summary }) : `Would undo change ${summary.n} (${summary.op} ${summary.ids.join(', ')}, ${summary.ts}): back to ${text}.\nNothing written: it needs --apply.`);
  undoLast(home);
  applySkillLinks(home, linksFor(values, readState(home), { grow: last.entry.op !== 'add' }));
  console.log(values.json ? JSON.stringify({ applied: true, ...summary }) : `Undid change ${summary.n} (${summary.op} ${summary.ids.join(', ')}): back to ${text}.`);
}

function denyNames(_pos, values) {
  if (values['set-file']) saveDenyNames(DEFAULT_DENY_FILE, fs.readFileSync(path.resolve(values['set-file']), 'utf8').split('\n').map((l) => l.trim()).filter(Boolean));
  const names = listDenyNames(DEFAULT_DENY_FILE);
  if (values.json) return console.log(JSON.stringify({ names, file: DEFAULT_DENY_FILE }, null, 2));
  console.log(names.length ? names.join('\n') : `no names yet (${DEFAULT_DENY_FILE})`);
}

const COMMANDS = { status, preset, undo, 'deny-names': denyNames };

export async function runBrainCommand(sub, rest) {
  const command = Object.hasOwn(COMMANDS, sub) ? COMMANDS[sub] : null;
  if (!command) throw new Error(`unknown "mg brain" subcommand: ${sub} (known: ${Object.keys(COMMANDS).join(', ')})`);
  const { positionals, values } = parseArgs({ args: rest, allowPositionals: true, options: OPTIONS });
  command(positionals, values);
}
