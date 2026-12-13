// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T66); living-docs-exempt — behaviour documented in vaults.mjs and the plan
// Managing the vaults file from a screen or a command: list, add, remove, switch on or off, and named sets ("work", "private and work").
// Two promises, tested: (1) the folders of a vault are NEVER touched (removing or switching off a vault edits the file only), and (2) a change that
// would leave the file unreadable is refused before anything is written, so the service never meets a half-written file.
// The comments and the order of the file are kept (YAML.parseDocument), and the new text goes in by writing a sibling file and renaming it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { configFile, readVaultConfig, VAULT_NAME } from './vault-config.mjs';
import { lockState } from './vault-lock.mjs';

const expand = (p) => p.replace(/^~(?=\/|$)/, os.homedir());

function load(file) {
  const at = file || configFile();
  const text = fs.existsSync(at) ? fs.readFileSync(at, 'utf8') : '';
  const doc = YAML.parseDocument(text || 'vaults: []\n');
  if (doc.errors.length > 0) throw new Error(`${at}: not valid YAML (${doc.errors[0].message})`);
  return { at, doc, existed: text !== '' };
}

const entries = (doc) => {
  const seq = doc.get('vaults');
  return seq && seq.items ? seq.items : [];
};
const field = (item, key) => (item && typeof item.get === 'function' ? item.get(key) : undefined);

/** Writes `doc` to `at` only if the result reads back as a valid file; returns the new state. Nothing is written when it would not. */
function save({ at, doc }) {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  const tmp = path.join(path.dirname(at), `.${path.basename(at)}.tmp-${process.pid}`);
  fs.writeFileSync(tmp, String(doc));
  try {
    readVaultConfig({ file: tmp });
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw new Error(String(e.message).split(tmp).join(at));
  }
  fs.renameSync(tmp, at);
  return listVaults({ file: at });
}

/** Every vault of the file, switched on or off, with what a screen needs: is the folder there, who may write, which sets hold it. Never throws on a missing folder. */
export function listVaults({ file } = {}) {
  const { at, doc, existed } = load(file);
  const plain = doc.toJS() ?? {};
  const items = entries(doc);
  const sets = plain.sets && typeof plain.sets === 'object' ? plain.sets : {};
  const vaults = items.map((item, i) => {
    const raw = path.resolve(path.dirname(at), expand(String(field(item, 'path') ?? '')));
    const name = String(field(item, 'name') ?? '');
    const protect = (field(item, 'protect')?.toJSON?.() ?? []).map((prefix) => {
      const folder = prefix === '.' ? raw : path.join(raw, prefix);
      return { dir: prefix, state: !fs.existsSync(folder) ? 'missing' : lockState(folder) };
    });
    return {
      name,
      path: raw,
      mode: field(item, 'mode') ?? (i === 0 ? 'read-write' : 'read'),
      enabled: field(item, 'enabled') ?? true,
      folderPresent: fs.existsSync(raw) && fs.statSync(raw).isDirectory(),
      sets: Object.entries(sets).filter(([, list]) => Array.isArray(list) && list.includes(name)).map(([s]) => s),
      protect,
    };
  });
  return { file: at, exists: existed, vaults, sets, activeSet: plain.active_set ?? null };
}

/**
 * Adds a vault. The folder must exist; the name must be new and written with letters, digits, dot, dash or underscore. The first vault of a new file is
 * writable, every other one is read-only unless `mode` says otherwise (a person adds a folder to be searched, not to be written into).
 */
export function addVault({ file, name, folder, mode }) {
  if (typeof name !== 'string' || !VAULT_NAME.test(name)) throw new Error(`vault name "${name}" is not allowed: use letters, digits, dot, dash and underscore`);
  if (typeof folder !== 'string' || folder === '') throw new Error('a folder is needed');
  const abs = path.resolve(expand(folder));
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error(`the folder ${abs} does not exist`);
  if (mode !== undefined && mode !== 'read' && mode !== 'read-write') throw new Error(`mode must be read or read-write (got "${mode}")`);
  const state = load(file);
  if (entries(state.doc).some((v) => field(v, 'name') === name)) throw new Error(`a vault named "${name}" is already in ${state.at}`);
  if (!state.doc.has('vaults') || entries(state.doc).length === 0) state.doc.set('vaults', state.doc.createNode([]));
  const first = entries(state.doc).length === 0;
  const item = { name, path: abs };
  if (mode !== undefined && !(first && mode === 'read-write')) item.mode = mode;
  state.doc.get('vaults').add(state.doc.createNode(item));
  return save(state);
}

/** Takes a vault out of the file (and out of every set). The folder and its notes are not touched. The last vault cannot be removed: the file must keep one. */
export function removeVault({ file, name }) {
  const state = load(file);
  const seq = state.doc.get('vaults');
  const at = entries(state.doc).findIndex((v) => field(v, 'name') === name);
  if (at < 0) throw new Error(`no vault named "${name}" in ${state.at}`);
  if (entries(state.doc).length === 1) throw new Error('the last vault cannot be removed: the file must keep at least one');
  seq.delete(at);
  for (const set of Object.keys(state.doc.toJS().sets ?? {})) {
    const list = state.doc.getIn(['sets', set]);
    const idx = list.items.findIndex((n) => (n && n.value !== undefined ? n.value : n) === name);
    if (idx >= 0) list.delete(idx);
    if (list.items.length === 0) {
      state.doc.deleteIn(['sets', set]);
      if (state.doc.get('active_set') === set) state.doc.delete('active_set');
    }
  }
  return save(state);
}

/** Switches a vault on or off. Off keeps it in the file and out of every search and screen; its folder is not touched. At least one vault must stay on. */
export function setEnabled({ file, name, enabled }) {
  const state = load(file);
  const item = entries(state.doc).find((v) => field(v, 'name') === name);
  if (!item) throw new Error(`no vault named "${name}" in ${state.at}`);
  if (enabled) item.delete('enabled');
  else item.set('enabled', false);
  return save(state);
}

/** Defines (or replaces) a named set of vaults. */
export function defineSet({ file, name, vaults }) {
  if (typeof name !== 'string' || !VAULT_NAME.test(name)) throw new Error(`set name "${name}" is not allowed: use letters, digits, dot, dash and underscore`);
  if (!Array.isArray(vaults) || vaults.length === 0) throw new Error('a set needs at least one vault name');
  const state = load(file);
  state.doc.setIn(['sets', name], state.doc.createNode([...new Set(vaults)]));
  return save(state);
}

/** Removes a set. If it was the active one, every vault that is switched on is used again. */
export function dropSet({ file, name }) {
  const state = load(file);
  if (!state.doc.hasIn(['sets', name])) throw new Error(`no set named "${name}" in ${state.at}`);
  state.doc.deleteIn(['sets', name]);
  if (state.doc.get('active_set') === name) state.doc.delete('active_set');
  if (state.doc.get('sets') && state.doc.get('sets').items.length === 0) state.doc.delete('sets');
  return save(state);
}

/** Chooses which set the app reads (`null`: no set, every vault that is switched on). */
export function useSet({ file, name }) {
  const state = load(file);
  if (name === null || name === undefined) state.doc.delete('active_set');
  else {
    if (!state.doc.hasIn(['sets', name])) throw new Error(`no set named "${name}" in ${state.at}`);
    state.doc.set('active_set', name);
  }
  return save(state);
}

/** Adds (`on`) or takes away a folder from the list of folders of a vault that can be locked (`dir` is a folder inside the vault, with `.` for all of it). Nothing is locked or unlocked. */
export function setProtect({ file, name, dir, on }) {
  const state = load(file);
  const item = entries(state.doc).find((v) => field(v, 'name') === name);
  if (!item) throw new Error(`no vault named "${name}" in ${state.at}`);
  const clean = dir === '.' || dir === './' ? '.' : String(dir).replace(/^\.\//, '').replace(/\/*$/, '/');
  if (clean !== '.' && (clean === '/' || clean.startsWith('/') || clean.split('/').includes('..'))) throw new Error(`"${dir}" must be a folder inside the vault`);
  const current = (field(item, 'protect')?.toJSON?.() ?? []).filter((p) => p !== clean);
  if (on) current.push(clean);
  if (current.length === 0) item.delete('protect');
  else item.set('protect', state.doc.createNode(current));
  return save(state);
}
