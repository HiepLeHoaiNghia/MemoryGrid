// plan: plans/ms-261124-vaults-single-index/plan.md (steps 2-4b). living-docs-exempt — behaviour documented in docs/memory-contract.md and ADR 2026-11-24.
//
// Vaults: the folders a person chooses for the memory service. One file lists them; all of them are mounted into ONE index (tier0/index.mjs), so
// scores are comparable and the question is embedded once: splitting notes into folders does not change how they rank. A note's address is
// <vault>/<path relative to the vault>. Nothing outside a declared vault can be reached. With no file the service behaves exactly as with one
// MG_MEMORY_VAULT (no vault name in any path).
//
//   ${XDG_CONFIG_HOME:-~/.config}/memorygrid/vaults.yaml           (MG_MEMORY_VAULTS_FILE overrides the path)
//     search:                          # optional; every field optional
//       mode: hybrid                   # hybrid (default) | keyword | semantic
//       model: bge-m3                  # embedding model (the environment variable MG_MEMORY_EMBED_MODEL wins)
//       ollama_url: http://127.0.0.1:11434
//       min_score: 0.5                 # similarity floor; needed for a model that has no measured one
//     vaults:
//       - name: work                   # letters, digits . _ -   (the first path segment of every result)
//         path: ~/notes/work           # a folder that exists; relative paths are read from this file's folder
//         mode: read-write             # read-write (default for the first vault) | read (default for the others)
//         include: [ideas/]            # optional folder prefixes inside the vault; no include means all of it
//         exclude: [ideas/old/]        # optional
//         semantic: auto               # auto (default) | off
//         respect_gitignore: true      # true (default): a git vault indexes what git lists; false: every .md under it
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBackend as createTier0, describeVault, SKIP_DIRS } from './tier0/index.mjs';
import { createBackend as createWithOllama, ollamaEmbedder, MODELS } from './tier0/with-ollama.mjs';
import { readVaultConfig, writableVault } from './vault-config.mjs';

export { configFile, readVaultConfig, writableVault } from './vault-config.mjs';

const INSTALL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const DEFAULT_MODEL = 'bge-m3';
export const COST_HINT = 'vector search needs Ollama and about 1.2 GB for bge-m3 (ollama pull bge-m3); keyword search works without it';
const OWN_FLOOR = 'set by you, not measured';

/** Is Ollama answering, and which models does it hold? Never throws: "not reachable" is an answer. */
export async function probeOllama(url = process.env.OLLAMA_URL || 'http://127.0.0.1:11434') {
  try {
    const res = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return { reachable: false, models: [] };
    const body = await res.json();
    return { reachable: true, models: (body.models || []).map((m) => m.name) };
  } catch {
    return { reachable: false, models: [] };
  }
}

/**
 * Should this vault use vector search, and if not, why. A model needs a similarity floor: a measured one (four models), or one the person sets
 * with search.min_score and is told is theirs. Without either, a nonsense query would return its nearest notes, so vectors stay off and the
 * reason says how to turn them on. Never an error: a vault with no vector search still has keyword search.
 */
export async function resolveSemantic(vault, { env = process.env, probe = probeOllama, legacy = false, search = {} } = {}) {
  if (vault.semantic === 'off') return { on: false, reason: 'turned off in the vault settings' };
  if (search.mode === 'keyword') return { on: false, reason: 'search mode is keyword' };
  const raw = env.MG_MEMORY_EMBED_MODEL !== undefined ? env.MG_MEMORY_EMBED_MODEL : search.model;
  if (legacy && !raw) return { on: false, reason: 'MG_MEMORY_EMBED_MODEL is not set', hint: COST_HINT };
  if (raw === '') return { on: false, reason: 'MG_MEMORY_EMBED_MODEL is empty (vector search turned off)' };
  const model = raw || DEFAULT_MODEL;
  const own = search.min_score !== undefined;
  if (!MODELS[model] && !own) {
    return { on: false, model, reason: `model ${model} has no measured similarity floor, so a nonsense query would return its nearest notes`, hint: `set search.min_score to use it anyway (the floor is then yours), or use one of: ${Object.keys(MODELS).join(', ')}` };
  }
  const url = env.OLLAMA_URL || search.ollama_url || 'http://127.0.0.1:11434';
  const seen = await probe(url);
  if (!seen.reachable) return { on: false, model, reason: `Ollama is not reachable at ${url}`, hint: COST_HINT };
  if (!seen.models.some((m) => m === model || m.startsWith(`${model}:`))) return { on: false, model, reason: `model ${model} is not pulled (run: ollama pull ${model})` };
  return { on: true, model, multilingual: MODELS[model]?.multilingual ?? false, floor: own ? OWN_FLOOR : 'measured' };
}

const keyOf = (p) => crypto.createHash('sha1').update(p).digest('hex').slice(0, 12);

/**
 * Is this folder small enough to be taken for a notes folder without anyone saying so? At most `maxNotes` markdown files and `maxEntries` files and folders (the folders the indexer skips are not counted).
 * In a git repository the notes are counted the way the indexer lists them (`git ls-files`), so a `.venv` or anything `.gitignore` hides does not count. The walk stops as soon as a limit is passed,
 * so a huge folder costs a moment, not minutes. (plan-exempt — plans/ms-261204-engine-app/plan.md, Phase 47, T132)
 */
export const IMPLICIT_LIMITS = { maxNotes: 10_000, maxEntries: 100_000 };
export function folderTooBig(dir, { maxNotes, maxEntries } = IMPLICIT_LIMITS) {
  if (fs.existsSync(path.join(dir, '.git'))) {
    try {
      const raw = execFileSync('git', ['-C', dir, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { maxBuffer: 256 * 1024 * 1024, timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
      let notes = 0;
      for (const rel of raw.split('\0')) if (rel.toLowerCase().endsWith('.md') && !rel.split('/').some((seg) => SKIP_DIRS.has(seg))) notes++;
      return notes > maxNotes;
    } catch { /* not a usable repository: count by walking */ }
  }
  let notes = 0;
  let entries = 0;
  const stack = [dir];
  while (stack.length) {
    let list;
    try { list = fs.readdirSync(stack.pop(), { withFileTypes: true }); } catch { continue; }
    for (const e of list) {
      entries++;
      if (entries > maxEntries) return true;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(path.join(e.parentPath ?? e.path, e.name));
      } else if (e.isFile() && e.name.toLowerCase().endsWith('.md') && ++notes > maxNotes) return true;
    }
  }
  return false;
}

/**
 * The folder a command falls back to when no vaults file and no MG_MEMORY_VAULT name one: the current folder, so that a person who runs `mg` inside their notes folder needs no setup.
 * Not when that folder is inside the install folder and the install folder is not a MemoryGrid repository (its registry is missing): in the engine app the install folder is INSIDE the signed app and
 * the app starts its commands there, so the fallback would keep notes in the app, which breaks its signature and loses them on the next update. (plan-exempt — plans/ms-261204-engine-app/plan.md, Phase 46, T129)
 * Not either when the folder is too big to be a notes folder (`folderTooBig`): `/tmp`, a home folder or a disk would be indexed whole, for minutes (Phase 47, T132). MG_MEMORY_VAULT names the vault
 * on purpose, so it is never counted. `installRoot`, `cwd` and `limits` are test seams.
 */
export function fallbackVaultDir(env = process.env, { installRoot = INSTALL_DIR, cwd = process.cwd(), limits = IMPLICIT_LIMITS } = {}) {
  if (env.MG_MEMORY_VAULT) return path.resolve(env.MG_MEMORY_VAULT);
  const dir = path.resolve(cwd);
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const rel = path.relative(real(installRoot), real(dir));
  const inside = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  const isRepo = fs.existsSync(path.join(installRoot, 'projects', '00-project-registry.md'));
  if (inside && !isRepo) throw new Error('no vault to keep notes in: the current folder is the install folder, which is not a MemoryGrid repository, and no vault is set up. Set one up first (the Setup of the app, or list it in ~/.config/memorygrid/vaults.yaml), or run this inside your notes folder');
  if (folderTooBig(dir, limits)) throw new Error(`the current folder is not used as a vault by itself: it holds more than ${limits.maxNotes} notes (.md files) or more than ${limits.maxEntries} files and folders, which is too much to be a notes folder. Say which folder is the vault: set MG_MEMORY_VAULT=<folder> for one command, or run "mg memory init --into <folder>" once`);
  return dir;
}

/** The single-vault service as it always was: MG_MEMORY_VAULT (default: the current folder), vectors only when MG_MEMORY_EMBED_MODEL is set. */
export function openSingle(env = process.env) {
  const vault = fallbackVaultDir(env);
  if (!fs.existsSync(vault)) throw new Error(`MG_MEMORY_VAULT does not exist: ${vault}`);
  const dataDir = env.MG_MEMORY_DATA || path.join(os.homedir(), '.cache', 'mg-memory', keyOf(vault));
  const model = env.MG_MEMORY_EMBED_MODEL;
  return model ? createWithOllama({ vaultRoot: vault, dataDir, model }) : createTier0({ vaultRoot: vault, dataDir });
}

/**
 * The folder the commands that write notes use: the first writable vault, or MG_MEMORY_VAULT, or the current folder (see fallbackVaultDir). `read: true` is for a command that only LOOKS (the skill board
 * and the saved reports): with no vault it gets the current folder, which holds nothing, instead of a refusal, so the app's screens answer "nothing yet" before a vault is set up.
 * (plan-exempt — plans/ms-261204-engine-app/plan.md, Phase 46, T129)
 */
export function defaultVaultRoot(env = process.env, { read = false } = {}) {
  const cfg = readVaultConfig({ env });
  if (cfg) return writableVault(cfg).path;
  return read ? path.resolve(env.MG_MEMORY_VAULT || process.cwd()) : fallbackVaultDir(env);
}

/**
 * The folder the commands that only LOOK use (hygiene, consolidate, dream, conflicts, the list of old notes): the vault named, or, with no name, the FIRST vault of the file that is switched on, whatever its mode.
 * A vault set to `read` is searched and never written into, and looking at it is not writing, so it must be lookable; `defaultVaultRoot` (the first WRITABLE vault) would send these commands to a small sample
 * vault whenever the person's real vault is `read`. With no vaults file it is what `defaultVaultRoot` gives. (plan-exempt — plans/ms-261204-engine-app/plan.md, Phase 54, T151)
 */
export function lookVaultRoot(env = process.env, { name } = {}) {
  const cfg = readVaultConfig({ env });
  if (!cfg) {
    if (name !== undefined) throw new Error(`there is no vaults.yaml, so there is no vault named "${name}" (write one with: mg memory init)`);
    return defaultVaultRoot(env);
  }
  if (name === undefined) return cfg.vaults[0].path;
  const vault = cfg.vaults.find((v) => v.name === name);
  if (!vault) throw new Error(`no vault named "${name}" is switched on (the vaults: ${cfg.vaults.map((v) => v.name).join(', ')})`);
  return vault.path;
}

/**
 * Why a note of another vault is "no such note" for renewing: renewing works only in the first writable vault. Returns the sentence to add to that refusal, or null when there is
 * nothing to add (no vaults file, no other vault, or no writable vault). (plan-exempt — plans/ms-261204-engine-app/plan.md, Phase 55, T154)
 */
export function renewScopeHint(env = process.env) {
  const cfg = readVaultConfig({ env });
  if (!cfg) return null;
  const writable = cfg.vaults.find((v) => v.mode === 'read-write');
  const others = writable ? cfg.vaults.filter((v) => v !== writable).map((v) => v.name) : [];
  if (!writable || others.length === 0) return null;
  return `in "${writable.name}", the only vault renew works in (read-write); the other vaults (${others.join(', ')}) are only looked at`;
}

/**
 * Opens every configured vault as ONE index. `dataBase` holds the derived index and may be deleted at any time.
 * Test seams: `embedder` replaces the Ollama one (used for every vault whose semantic is not off) and `autoEmbed` turns background embedding off.
 */
export async function openVaults(config, { dataBase, env = process.env, probe = probeOllama, embedder, autoEmbed } = {}) {
  const base = dataBase || env.MG_MEMORY_DATA || path.join(os.homedir(), '.cache', 'mg-memory', 'vaults');
  const search = config.search ?? {};
  const states = await Promise.all(config.vaults.map((v) => resolveSemantic(v, { env, probe, search })));
  let active = embedder;
  if (!active) {
    const on = states.find((s) => s.on);
    if (on) {
      active = ollamaEmbedder({ model: on.model, url: env.OLLAMA_URL || search.ollama_url });
      if (on.floor === OWN_FLOOR) {
        active.minScore = search.min_score;
        delete active.minScoreShort;
      }
    }
  }
  const mounts = config.vaults.map((v, i) => ({
    name: v.name,
    root: v.path,
    include: v.include,
    exclude: v.exclude,
    respectGitignore: v.respectGitignore,
    semantic: embedder ? v.semantic !== 'off' : states[i].on,
    writable: v.mode === 'read-write',
  }));
  const dataDir = path.join(base, `index-${keyOf(config.vaults.map((v) => `${v.name}=${v.path}`).join('|'))}`);
  return createTier0({ mounts, dataDir, embedder: active, ...(autoEmbed === undefined ? {} : { autoEmbed }), mode: search.mode ?? 'hybrid' });
}

/** What the service opens for this environment: the configured vaults, or the single MG_MEMORY_VAULT as before. */
export async function openFromEnv(env = process.env) {
  const config = readVaultConfig({ env });
  return config ? openVaults(config, { env }) : openSingle(env);
}

/** One row per vault for `mg memory status`: what is indexed, what is not and why, who may write, and whether vector search is on. */
export async function describeVaults(config, { env = process.env, probe = probeOllama } = {}) {
  const vaults = config ? config.vaults : [{ name: '(default)', path: path.resolve(env.MG_MEMORY_VAULT || process.cwd()), include: [], exclude: [], semantic: 'auto', mode: 'read-write', respectGitignore: true }];
  const search = config?.search ?? {};
  const rows = [];
  for (const v of vaults) {
    if (!config && !env.MG_MEMORY_VAULT && folderTooBig(v.path)) {
      // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 47, T132): the current folder is too big to be a vault by itself, so it is not walked here either
      rows.push({ name: v.name, path: v.path, mode: v.mode, files: 0, hidden_by_gitignore: 0, too_large: 0, max_file_bytes: 1_000_000, note: `this folder is not used as a vault by itself: it holds more than ${IMPLICIT_LIMITS.maxNotes} notes or ${IMPLICIT_LIMITS.maxEntries} files and folders (set MG_MEMORY_VAULT=<folder>, or run "mg memory init --into <folder>")`, semantic: await resolveSemantic(v, { env, probe, legacy: true, search }) });
      continue;
    }
    const counts = describeVault(v.path, { respectGitignore: v.respectGitignore, include: v.include, exclude: v.exclude });
    rows.push({ name: v.name, path: v.path, mode: v.mode, ...counts, semantic: await resolveSemantic(v, { env, probe, legacy: !config, search }) });
  }
  return rows;
}
