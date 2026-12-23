// plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 4, approved: APPROVE: build ms-261203-brain-presets): the state of a brain on a machine, and the changes to it.
//
// The state is one small file, `<home>/.config/memorygrid/brain.yaml`: the brain presets that are loaded and the single features switched on by id. A change (add or remove presets) is a
// command in the sense of the Command pattern: it is planned first (nothing is written), applied only on request, and every applied change keeps a snapshot of what it replaced in
// `<home>/.config/memorygrid/brain-journal/`, so `undo` puts back exactly the bytes that were there. Nothing outside that folder is read or written here.
// What this does NOT do: install the hooks, skills and commands that a feature names (`mg brain` links the skills, through skill-links.mjs). `notInstalled` says so in every plan.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { configDir } from './catalog.mjs';
import { resolveBrain } from './resolver.mjs';
import { isId } from './schema.mjs';

export const stateFile = (home) => path.join(configDir(home), 'brain.yaml');
export const journalDir = (home) => path.join(configDir(home), 'brain-journal');

const HEADER = '# managed by `mg brain`; change it with `mg brain preset add|remove`, undo with `mg brain undo`\n';

/** { exists, raw (text or null), presets, features, error }. A file that cannot be read is reported, never replaced. */
export function readState(home) {
  const file = stateFile(home);
  if (!fs.existsSync(file)) return { exists: false, raw: null, presets: [], features: [], error: null };
  const raw = fs.readFileSync(file, 'utf8');
  try {
    const value = YAML.parse(raw) ?? {};
    const list = (v) => (Array.isArray(v) && v.every(isId) ? v : null);
    const presets = value.presets === undefined ? [] : list(value.presets);
    const features = value.features === undefined ? [] : list(value.features);
    if (typeof value !== 'object' || Array.isArray(value) || presets === null || features === null) return { exists: true, raw, presets: [], features: [], error: `${file}: "presets" and "features" must be lists of ids` };
    return { exists: true, raw, presets, features, error: null };
  } catch (e) {
    return { exists: true, raw, presets: [], features: [], error: `${file}: not readable as YAML (${String(e.message).split('\n')[0]})` };
  }
}

/** The text of a state, or null when it is empty (an empty brain is no file). */
export const textOf = ({ presets, features }) => (presets.length || features.length ? `${HEADER}${YAML.stringify({ presets, features }, { lineWidth: 0 })}` : null);

/** What the features of a brain name and the machine does not have an installer for yet. */
function notInstalled(features) {
  const out = { hooks: [], skills: [], commands: [] };
  for (const f of features) for (const kind of Object.keys(out)) out[kind].push(...(f.provides?.[kind] || []));
  for (const kind of Object.keys(out)) out[kind] = [...new Set(out[kind])].sort();
  return out;
}

/**
 * Plans adding or removing presets. Returns { ok, errors, before, after, added, removed, notInstalled, nextState }.
 * `nextState` is the state that would be written; nothing is written here. A change is refused (ok false) when a preset does not exist, is not loaded (remove) or is already loaded (add),
 * when the file is unreadable, or when the Resolver refuses the resulting brain.
 */
export function planChange({ state, op, ids, features, presets }) {
  const errors = [];
  if (state.error) errors.push(state.error);
  const known = new Set(presets.map((p) => p.id));
  for (const id of ids) {
    if (!known.has(id)) errors.push(`brain preset "${id}" does not exist (known: ${[...known].join(', ')})`);
    else if (op === 'add' && state.presets.includes(id)) errors.push(`brain preset "${id}" is already loaded`);
    else if (op === 'remove' && !state.presets.includes(id)) errors.push(`brain preset "${id}" is not loaded`);
  }
  const nextPresets = op === 'add' ? [...state.presets, ...ids.filter((id) => !state.presets.includes(id))] : state.presets.filter((id) => !ids.includes(id));
  const nextState = { presets: nextPresets, features: state.features };
  const before = resolveBrain({ features, presets, loaded: state.presets, enable: state.features });
  const after = resolveBrain({ features, presets, loaded: nextPresets, enable: state.features });
  if (!after.ok) errors.push(...after.errors);
  const beforeIds = new Set(before.ok ? before.order : []);
  const afterIds = new Set(after.ok ? after.order : []);
  const added = [...afterIds].filter((id) => !beforeIds.has(id)).sort();
  const removed = [...beforeIds].filter((id) => !afterIds.has(id)).sort();
  return { ok: errors.length === 0, errors, before: before.ok ? before.order : [], after: after.ok ? after.order : [], added, removed, notInstalled: notInstalled(after.ok ? after.features.filter((f) => added.includes(f.id)) : []), nextState };
}

const pad = (n) => String(n).padStart(6, '0');

/** Writes a planned change: first the snapshot of what it replaces, then the state file (or its removal). Returns the journal entry. */
export function applyChange(home, change, { op, ids, now = () => new Date() }) {
  const state = readState(home);
  if (state.error) throw new Error(`refusing to write over an unreadable state: ${state.error}`);
  const dir = journalDir(home);
  fs.mkdirSync(dir, { recursive: true });
  const n = fs.readdirSync(dir).filter((f) => /^\d{6}-/.test(f)).length + 1;
  const after = textOf(change.nextState);
  const entry = { n, ts: now().toISOString(), op, ids, before: state.raw, after };
  fs.writeFileSync(path.join(dir, `${pad(n)}-${op}.json`), `${JSON.stringify(entry, null, 2)}\n`);
  const file = stateFile(home);
  if (after === null) fs.rmSync(file, { force: true });
  else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, after);
  }
  return entry;
}

/** The latest journal entry that has not been undone, or null. */
export function lastEntry(home) {
  const dir = journalDir(home);
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((f) => /^\d{6}-.*\.json$/.test(f)).sort();
  if (!files.length) return null;
  const file = files[files.length - 1];
  return { file: path.join(dir, file), entry: JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) };
}

/** Puts back the state that the latest entry replaced, byte for byte, and moves that entry to `undone/`. Returns the entry, or null when there is nothing to undo. */
export function undoLast(home) {
  const last = lastEntry(home);
  if (!last) return null;
  const file = stateFile(home);
  if (last.entry.before === null) fs.rmSync(file, { force: true });
  else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, last.entry.before);
  }
  const undone = path.join(journalDir(home), 'undone');
  fs.mkdirSync(undone, { recursive: true });
  fs.renameSync(last.file, path.join(undone, path.basename(last.file)));
  return last.entry;
}
