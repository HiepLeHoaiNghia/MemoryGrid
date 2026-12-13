// plan: plans/ms-261124-vaults-single-index/plan.md (step 4). living-docs-exempt — behaviour documented in presets/developer.yaml and ADR 2026-11-24.
//
// Presets: data that writes a vaults.yaml. A preset lists folders to create and the vaults to declare; `mg memory init` turns it into the file
// and the folders and stops there. There is no hidden rule behind a preset: after init the file on disk is the whole configuration, and a person
// can write a preset of their own in the same format (`--preset-file`).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { configFile, readVaultConfig } from './vault-config.mjs';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'presets');
const VAULT_KEYS = ['name', 'path', 'mode', 'include', 'exclude', 'semantic', 'respect_gitignore'];

export const listPresets = () => (fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.endsWith('.yaml')).map((f) => f.slice(0, -'.yaml'.length)).sort() : []);

/** A folder named by a preset is relative and stays inside the target: a preset can never create or point at anything outside it. */
function inside(rel, what) {
  if (typeof rel !== 'string' || rel === '' || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) throw new Error(`${what} "${rel}" must stay inside the target folder (a relative path without ..)`);
  return rel;
}

/** Reads and checks a preset: by name from the shipped presets, or from a file the person wrote. */
export function loadPreset({ name, file } = {}) {
  let at = file ? path.resolve(file) : null;
  if (!at) {
    const names = listPresets();
    if (!names.includes(name)) throw new Error(`unknown preset "${name}" (available: ${names.join(', ') || 'none'}); or write your own and pass --preset-file`);
    at = path.join(DIR, `${name}.yaml`);
  }
  if (!fs.existsSync(at)) throw new Error(`preset file not found: ${at}`);
  const doc = YAML.parse(fs.readFileSync(at, 'utf8'));
  if (!doc || typeof doc !== 'object') throw new Error(`${at}: a preset is a block with folders and vaults`);
  const folders = doc.folders ?? [];
  if (!Array.isArray(folders)) throw new Error(`${at}: folders must be a list`);
  folders.forEach((f) => inside(f, 'preset folder'));
  if (!Array.isArray(doc.vaults) || doc.vaults.length === 0) throw new Error(`${at}: a preset needs at least one vault`);
  doc.vaults.forEach((v) => inside(v?.path ?? '', `vault "${v?.name}" path`));
  return { name: doc.name ?? path.basename(at, '.yaml'), description: doc.description ?? '', folders, vaults: doc.vaults, search: doc.search };
}

/**
 * What init would do, as data: the file to write, its text and the folders to create. Never overwrites an existing vaults file: that file
 * is the person's. With no preset the result is the smallest valid file (one vault on the target folder) and no sub-folders.
 */
export function planInit({ preset, into, env = process.env } = {}) {
  if (!into) throw new Error('mg memory init needs --into <folder>: the folder that holds your notes');
  const target = path.resolve(into);
  const cfgFile = configFile(env);
  if (fs.existsSync(cfgFile)) throw new Error(`${cfgFile} already exists; init never overwrites it (edit it, or move it away first)`);
  const source = preset ?? { name: '', description: '', folders: [], vaults: [{ name: 'notes', path: '.' }] };
  const vaults = source.vaults.map((v) => {
    const entry = {};
    for (const key of VAULT_KEYS) if (v[key] !== undefined) entry[key] = key === 'path' ? path.resolve(target, v.path) : v[key];
    return entry;
  });
  const config = { ...(source.search ? { search: source.search } : {}), vaults };
  const header = `# Written by "mg memory init"${source.name ? ` (preset: ${source.name})` : ''}. This file is the whole configuration: edit it freely.\n# Check it any time with: mg memory status\n`;
  return { cfgFile, text: header + YAML.stringify(config), folders: source.folders.map((f) => path.join(target, f)), target };
}

/** Creates the folders and writes the file (never over an existing one), then reads it back; a file the reader rejects is removed. */
export function applyInit(plan) {
  fs.mkdirSync(plan.target, { recursive: true });
  for (const folder of plan.folders) fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(path.dirname(plan.cfgFile), { recursive: true });
  fs.writeFileSync(plan.cfgFile, plan.text, { flag: 'wx' });
  try {
    readVaultConfig({ file: plan.cfgFile });
  } catch (err) {
    fs.rmSync(plan.cfgFile, { force: true });
    throw err;
  }
}
