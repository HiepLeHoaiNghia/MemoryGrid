// plan: plans/ms-261124-engine-scope-allowlist/plan.md (steps 9, 12). living-docs-exempt — behaviour documented in vaults.mjs and ADR 2026-11-24.
//
// Reading the vaults file and nothing else, so a command that only needs to know WHERE the notes are (mg knowledge, learned, retro, route)
// does not load the search backend, SQLite or any embedding code. The file format is described in vaults.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';

export const VAULT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const NAME = VAULT_NAME;

export const configFile = (env = process.env) => env.MG_MEMORY_VAULTS_FILE || path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'memorygrid', 'vaults.yaml');

const expand = (p) => p.replace(/^~(?=\/|$)/, os.homedir());

function prefixList(vault, key, raw) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.some((p) => typeof p !== 'string')) throw new Error(`vault "${vault}": ${key} must be a list of folders inside the vault`);
  return raw.map((p) => {
    const clean = p.replace(/^\.\//, '').replace(/\/*$/, '/');
    if (clean.startsWith('/') || clean.split('/').includes('..')) throw new Error(`vault "${vault}": ${key} entry "${p}" must stay inside the vault`);
    return clean;
  });
}

/** `protect:` lists the folders of a vault that can be locked with a password (`.` is the whole vault). Whether one is locked now is on the disk (a lock file in it), not in this file. */
function protectList(vault, raw) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.some((p) => typeof p !== 'string')) throw new Error(`vault "${vault}": protect must be a list of folders inside the vault (or "." for all of it)`);
  return raw.map((p) => (p === '.' || p === './' ? '.' : prefixList(vault, 'protect', [p])[0]));
}

/**
 * Reads the vaults file. Returns null when there is none (not an error: the service then runs on MG_MEMORY_VAULT as before).
 * A bad file throws a message that names the entry, so the person can fix the line.
 */
export function readVaultConfig({ file, env = process.env } = {}) {
  const at = file || configFile(env);
  if (!fs.existsSync(at)) return null;
  const doc = YAML.parse(fs.readFileSync(at, 'utf8')) ?? {};
  const entries = doc.vaults;
  if (!Array.isArray(entries) || entries.length === 0) throw new Error(`${at}: "vaults" must be a list with at least one vault`);
  const seen = new Set();
  const all = entries.map((e, i) => {
    if (!e || typeof e.name !== 'string' || e.name === '') throw new Error(`vault entry ${i + 1} needs a name`);
    if (!NAME.test(e.name)) throw new Error(`vault name "${e.name}" is not allowed: use letters, digits, dot, dash and underscore`);
    if (seen.has(e.name)) throw new Error(`duplicate vault name "${e.name}"`);
    seen.add(e.name);
    if (typeof e.path !== 'string' || e.path === '') throw new Error(`vault "${e.name}" needs a path`);
    const folder = path.resolve(path.dirname(at), expand(e.path));
    // A vault that is switched off may point at a folder that is not there right now (a cloud drive that is not mounted): that is not an error until it is switched on.
    const enabled = e.enabled ?? true;
    if (typeof enabled !== 'boolean') throw new Error(`vault "${e.name}": enabled must be true or false`);
    const exists = fs.existsSync(folder) && fs.statSync(folder).isDirectory();
    if (!exists && enabled) throw new Error(`vault "${e.name}": folder ${folder} does not exist`);
    const semantic = e.semantic ?? 'auto';
    if (semantic !== 'auto' && semantic !== 'off') throw new Error(`vault "${e.name}": semantic must be auto or off (got "${semantic}")`);
    if (e.respect_gitignore !== undefined && typeof e.respect_gitignore !== 'boolean') throw new Error(`vault "${e.name}": respect_gitignore must be true or false`);
    // plan-exempt — plans/261208-progress-log/plan.md (Phase 1, T163): `progress_commit: hourly` lets `mg progress add` commit progress/ of a git vault at most once an hour; `off` (default) never does.
    if (e.progress_commit !== undefined && e.progress_commit !== 'hourly' && e.progress_commit !== 'off') throw new Error(`vault "${e.name}": progress_commit must be hourly or off (got "${e.progress_commit}")`);
    // plan-exempt — plans/261223-public-pm-ready/plan.md (Phase 4): `progress_push: daily` also pushes those commits, at most once a day and only to a private repository; `off` (default) never does.
    if (e.progress_push !== undefined && e.progress_push !== 'daily' && e.progress_push !== 'off') throw new Error(`vault "${e.name}": progress_push must be daily or off (got "${e.progress_push}")`);
    if (e.progress_push === 'daily' && e.progress_commit !== 'hourly') throw new Error(`vault "${e.name}": progress_push: daily needs progress_commit: hourly (there is nothing to push without a commit)`);
    // The first vault is writable by default, the others are read-only: a person adds a folder to be searched, not to be written into.
    const mode = e.mode ?? (i === 0 ? 'read-write' : 'read');
    if (!MODES.has(mode)) throw new Error(`vault "${e.name}": mode must be read or read-write (got "${mode}")`);
    return {
      name: e.name,
      path: exists ? fs.realpathSync(folder) : folder,
      include: prefixList(e.name, 'include', e.include),
      exclude: prefixList(e.name, 'exclude', e.exclude),
      protect: protectList(e.name, e.protect),
      semantic,
      mode,
      respectGitignore: e.respect_gitignore ?? true,
      progressCommit: e.progress_commit ?? 'off', // plan-exempt — plans/261208-progress-log/plan.md (Phase 1, T163)
      progressPush: e.progress_push ?? 'off',
      enabled,
    };
  });
  const sets = readSets(doc.sets, seen);
  const activeSet = doc.active_set ?? null;
  if (activeSet !== null && !sets[activeSet]) throw new Error(`${at}: active_set "${activeSet}" is not one of the sets (${Object.keys(sets).join(', ') || 'none defined'})`);
  const members = activeSet === null ? null : new Set(sets[activeSet]);
  // `vaults` is what the service opens: switched on, and inside the active set when one is chosen. `all` is every entry of the file, for the screen that manages them.
  const vaults = all.filter((v) => v.enabled && (members === null || members.has(v.name)));
  if (vaults.length === 0) throw new Error(`${at}: no vault is switched on (each one is enabled: false or outside the active set "${activeSet ?? ''}")`);
  return { file: at, vaults, all, sets, activeSet, search: readSearch(doc.search) };
}

/** The `sets:` block: named lists of vaults ("work", "private and work"). A set may only name vaults the file has. */
function readSets(raw, names) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('sets must be a block: a name, then the list of vault names it holds');
  const out = {};
  for (const [name, list] of Object.entries(raw)) {
    if (!NAME.test(name)) throw new Error(`set name "${name}" is not allowed: use letters, digits, dot, dash and underscore`);
    if (!Array.isArray(list) || list.length === 0 || list.some((n) => typeof n !== 'string')) throw new Error(`set "${name}" must be a list with at least one vault name`);
    for (const n of list) if (!names.has(n)) throw new Error(`set "${name}" names vault "${n}", which the file does not have`);
    out[name] = [...list];
  }
  return out;
}

const MODES = new Set(['read', 'read-write']);
const SEARCH_MODES = new Set(['hybrid', 'keyword', 'semantic']);

/** The `search:` block: how queries are answered. Every field is optional; what is absent keeps the default (hybrid when vectors are available). */
function readSearch(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('search must be a block with mode, model, ollama_url or min_score');
  if (raw.mode !== undefined && !SEARCH_MODES.has(raw.mode)) throw new Error(`search.mode must be hybrid, keyword or semantic (got "${raw.mode}")`);
  if (raw.min_score !== undefined && !(typeof raw.min_score === 'number' && raw.min_score >= -1 && raw.min_score <= 1)) throw new Error('search.min_score must be a number between -1 and 1');
  for (const key of ['model', 'ollama_url']) if (raw[key] !== undefined && (typeof raw[key] !== 'string' || raw[key] === '')) throw new Error(`search.${key} must be a non-empty text`);
  return { mode: raw.mode, model: raw.model, ollama_url: raw.ollama_url, min_score: raw.min_score };
}

/** The vault that notes may be written into (the first one with mode read-write). Throws, naming the file, when there is none. */
export function writableVault(config) {
  const vault = config.vaults.find((v) => v.mode === 'read-write');
  if (!vault) throw new Error(`no writable vault in ${config.file}: give one vault mode: read-write to let mg write notes into it`);
  return vault;
}
