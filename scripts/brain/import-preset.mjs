// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 22, threshold T49); living-docs-exempt — behaviour is in scripts/brain/FORMAT.md
// Import a brain preset from a folder somebody shared (the layout of FORMAT.md, version 1).
//
// What this does: reads the folder AS DATA, checks every rule of the format, and says what would be added (`planImport`, which writes nothing); on request copies the declarations,
// their documents and the files they list into the person's own folders (`applyImport`), keeping what it replaced so that `undoImport` puts back exactly the bytes that were there.
// What this never does: run, install, load or execute anything it reads. A hook, skill or command that a feature names is listed as "named but not installed". Nothing is
// written outside `<home>/.config/memorygrid/{features,presets,import-journal}`. A symbolic link anywhere in the folder is a refusal: a link could point out of it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { validateFeature, validatePreset } from './schema.mjs';
import { resolveBrain } from './resolver.mjs';
import { contractToolNames } from '../memory-core/conformance/contract.mjs';
import { configDir, userFeaturesDir, userPresetsDir } from './catalog.mjs';
import { MAX_FILES, MAX_TOTAL_BYTES } from './export-preset.mjs';

export const journalDir = (home) => path.join(configDir(home), 'import-journal');
const TOP = new Set(['brain-preset.yaml', 'NOT-SHIPPED.md', 'features']);
const IGNORED = new Set(['.DS_Store']);
const toPosix = (p) => p.split(path.sep).join('/');

/** { files: [{ rel, abs, size }], refused: [sentence] } for a folder: every file below it, or why the folder is not acceptable. Stops reading at the file limit. */
function inspect(folder) {
  const refused = [];
  let st;
  try {
    st = fs.lstatSync(folder);
  } catch {
    return { files: [], refused: [`${folder} does not exist`] };
  }
  if (st.isSymbolicLink()) return { files: [], refused: [`${folder} is a symbolic link; give the folder itself`] };
  if (!st.isDirectory()) return { files: [], refused: [`${folder} is not a folder`] };
  const files = [];
  let bytes = 0;
  const go = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (IGNORED.has(e.name)) continue;
      const abs = path.join(dir, e.name);
      const rel = toPosix(path.relative(folder, abs));
      const s = fs.lstatSync(abs);
      if (s.isSymbolicLink()) refused.push(`${rel} is a symbolic link; an import never follows links`);
      else if (s.isDirectory()) go(abs);
      else if (s.isFile()) {
        files.push({ rel, abs, size: s.size });
        bytes += s.size;
      } else refused.push(`${rel} is not a regular file`);
      if (files.length > MAX_FILES) return;
    }
  };
  go(folder);
  if (files.length > MAX_FILES) refused.push(`the folder holds more than ${MAX_FILES} files`);
  if (bytes > MAX_TOTAL_BYTES) refused.push(`the folder holds ${bytes} bytes; at most ${MAX_TOTAL_BYTES} are accepted`);
  return { files, refused };
}

/** The parsed value of a declaration, or an error sentence. The file must be UTF-8 text. */
function readDeclaration(file) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file.abs));
  } catch {
    return { error: `${file.rel} is not UTF-8 text` };
  }
  try {
    return { value: YAML.parse(text) };
  } catch (err) {
    return { error: `${file.rel} is not valid YAML (${String(err.message).split('\n')[0]})` };
  }
}

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/**
 * What importing `folder` would do. `catalog` is { features, presets } as the catalog reads them; `replace` allows replacing a feature or preset of the person's own that has the same id.
 * Returns { ok, refused: [sentence], preset, features, copies: [{ from, to }], replaces: [path], notInstalled, digest }. Writes nothing.
 */
export function planImport({ folder, catalog, home, replace = false }) {
  const root = path.resolve(folder);
  const seen = inspect(root);
  const refused = [...seen.refused];
  const empty = (extra = {}) => ({ ok: false, refused, preset: null, features: [], copies: [], replaces: [], notInstalled: { hooks: [], skills: [], commands: [] }, digest: null, ...extra });
  if (seen.files.length === 0 || seen.files.length > MAX_FILES) return empty();
  for (const f of seen.files) if (!TOP.has(f.rel.split('/')[0])) refused.push(`${f.rel} is not part of the preset format (version 1): only brain-preset.yaml, NOT-SHIPPED.md and features/ are read`);
  const byRel = new Map(seen.files.map((f) => [f.rel, f]));
  const presetFile = byRel.get('brain-preset.yaml');
  if (!presetFile) {
    refused.push('there is no brain-preset.yaml at the top of the folder: this is not a shared preset');
    return empty();
  }
  const presetRead = readDeclaration(presetFile);
  if (presetRead.error) {
    refused.push(presetRead.error);
    return empty();
  }
  const presetChecked = validatePreset(presetRead.value, 'brain-preset.yaml');
  if (!presetChecked.ok) {
    refused.push(...presetChecked.errors);
    return empty();
  }
  const preset = presetChecked.preset;

  // the features of the folder: features/<id>/feature.yaml, and the folder name is the id
  const featureDirs = [...new Set(seen.files.filter((f) => f.rel.startsWith('features/')).map((f) => f.rel.split('/')[1]))].sort();
  const shipped = [];
  for (const dirName of featureDirs) {
    const declFile = byRel.get(`features/${dirName}/feature.yaml`);
    if (!declFile) {
      refused.push(`features/${dirName} has no feature.yaml`);
      continue;
    }
    const read = readDeclaration(declFile);
    if (read.error) {
      refused.push(read.error);
      continue;
    }
    const checked = validateFeature(read.value, declFile.rel);
    if (!checked.ok) {
      refused.push(...checked.errors);
      continue;
    }
    const f = checked.feature;
    if (f.id !== dirName) refused.push(`${declFile.rel}: the id "${f.id}" is not the name of its folder "${dirName}"`);
    if (f.layer !== 'extra') refused.push(`${declFile.rel}: a shared feature is layer "extra"; "${f.layer}" belongs to the engine itself`);
    for (const entry of f.files) {
      const key = `features/${dirName}/${entry.replace(/^\.\//, '').replace(/\/$/, '')}`;
      if (!byRel.has(key) && !seen.files.some((x) => x.rel.startsWith(`${key}/`))) refused.push(`${declFile.rel}: it lists the file ${entry}, which is not in the folder`);
    }
    const tools = f.provides.tools.filter((t) => contractToolNames().includes(t));
    if (tools.length) refused.push(`${declFile.rel}: it provides the engine tool ${tools.join(', ')}; the names of the contract belong to the engine`);
    shipped.push({ ...f, dirName });
  }
  if (refused.length) return empty();

  // against what the person already has
  const held = new Map(catalog.features.map((f) => [f.id, f]));
  const replaces = [];
  for (const f of shipped) {
    const other = held.get(f.id);
    if (!other) continue;
    if (other.scope === 'core') refused.push(`the feature "${f.id}" is a core feature of the engine; a shared feature cannot take its id`);
    else if (other.scope !== 'user') refused.push(`the feature "${f.id}" is a feature of the MemoryGrid repository; a shared feature cannot take its id`);
    else if (!replace) refused.push(`you already have a feature of your own with the id "${f.id}" (${other.dir}); nothing is overwritten unless you say so (replace)`);
    else replaces.push(other.dir);
  }
  const heldPreset = catalog.presets.find((p) => p.id === preset.id);
  const userPresetsRoot = userPresetsDir(home);
  if (heldPreset) {
    const mine = heldPreset.file && path.resolve(heldPreset.file).startsWith(`${userPresetsRoot}${path.sep}`);
    if (!mine) refused.push(`the preset "${preset.id}" is a preset of the MemoryGrid repository; a shared preset cannot take its id`);
    else if (!replace) refused.push(`you already have a preset of your own with the id "${preset.id}" (${heldPreset.file}); nothing is overwritten unless you say so (replace)`);
    else replaces.push(path.dirname(heldPreset.file));
  }
  for (const extended of preset.extends) if (!catalog.presets.some((p) => p.id === extended)) refused.push(`the preset extends "${extended}", which you do not have`);
  const shippedIds = new Set(shipped.map((f) => f.id));
  for (const id of preset.features) if (!held.has(id) && !shippedIds.has(id)) refused.push(`the preset names the feature "${id}", which is neither in the folder nor in your engine (it may need a newer engine)`);
  for (const f of shipped) for (const r of f.requires) if (!held.has(r) && !shippedIds.has(r)) refused.push(`the feature "${f.id}" requires "${r}", which is neither in the folder nor in your engine`);
  if (refused.length) return empty();

  // does the brain resolve with it (circles, retired features, two features providing one tool)?
  const replacedIds = new Set(replace ? shipped.map((f) => f.id) : []);
  const target = path.join(userFeaturesDir(home));
  const newFeatures = shipped.map((f) => ({ ...f, scope: 'user', dir: path.join(target, f.id), base: path.join(target, f.id), file: path.join(target, f.id, 'feature.yaml'), unmanaged: false }));
  const newPreset = { ...preset, file: path.join(userPresetsRoot, preset.id, 'brain-preset.yaml') };
  const resolved = resolveBrain({
    features: [...catalog.features.filter((f) => !replacedIds.has(f.id)), ...newFeatures],
    presets: [...catalog.presets.filter((p) => p.id !== preset.id), newPreset],
    loaded: [preset.id],
  });
  if (!resolved.ok) {
    refused.push(...resolved.errors);
    return empty();
  }

  const copies = [];
  for (const f of shipped) {
    for (const file of seen.files.filter((x) => x.rel.startsWith(`features/${f.id}/`))) copies.push({ from: file.abs, to: path.join(target, f.id, file.rel.slice(`features/${f.id}/`.length)) });
  }
  copies.push({ from: presetFile.abs, to: path.join(userPresetsRoot, preset.id, 'brain-preset.yaml') });
  const notInstalled = { hooks: [], skills: [], commands: [] };
  for (const f of shipped) for (const k of Object.keys(notInstalled)) notInstalled[k].push(...f.provides[k].map((n) => `${n} (${f.id})`));
  const digest = sha(JSON.stringify(seen.files.map((f) => [f.rel, sha(fs.readFileSync(f.abs))])));
  return {
    ok: true,
    refused: [],
    preset: { id: preset.id, name: preset.name, description: preset.description, features: preset.features },
    features: shipped.map((f) => ({ id: f.id, name: f.name, plain: f.plain, files: f.files, replaces: held.get(f.id)?.scope === 'user' })),
    copies,
    replaces,
    notInstalled,
    digest,
  };
}

// ---- apply and undo -------------------------------------------------------------------------------------------------------

const within = (parent, child) => path.resolve(child).startsWith(`${path.resolve(parent)}${path.sep}`);

/** The files below `dir` with their bytes (base64), for the journal. */
function snapshot(dir) {
  const out = [];
  const go = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) go(abs);
      else if (e.isFile()) out.push({ path: abs, b64: fs.readFileSync(abs).toString('base64') });
    }
  };
  if (fs.existsSync(dir)) go(dir);
  return out;
}

/**
 * Copies what `planImport` said, after checking the folder is still what the person was shown (`expectDigest`, when given). Keeps a journal first. Returns { applied, preset, features, journal }.
 * Throws with a sentence when the plan is not ok or the folder changed; a failure half-way puts back what was written.
 */
export function applyImport({ folder, catalog, home, replace = false, expectDigest }) {
  const plan = planImport({ folder, catalog, home, replace });
  if (!plan.ok) throw new Error(`nothing imported: ${plan.refused.join('; ')}`);
  if (expectDigest !== undefined && expectDigest !== plan.digest) throw new Error('nothing imported: the folder is not the one you looked at (its files changed since the preview); look at it again');
  const base = configDir(home);
  for (const c of plan.copies) if (!within(base, c.to)) throw new Error(`nothing imported: ${c.to} is outside ${base}`);
  const replaced = plan.replaces.flatMap((d) => snapshot(d));
  const created = plan.copies.map((c) => c.to).filter((p) => !replaced.some((r) => r.path === p));
  const at = new Date().toISOString();
  const journalFile = path.join(journalDir(home), `${at.replace(/[:.]/g, '-')}-${plan.preset.id}.json`);
  fs.mkdirSync(journalDir(home), { recursive: true });
  fs.writeFileSync(journalFile, `${JSON.stringify({ schema: 1, preset: plan.preset.id, at, created, replaced }, null, 2)}\n`);
  try {
    for (const d of plan.replaces) fs.rmSync(d, { recursive: true, force: true });
    for (const c of plan.copies) {
      fs.mkdirSync(path.dirname(c.to), { recursive: true });
      fs.writeFileSync(c.to, fs.readFileSync(c.from), { mode: 0o644 }); // data: never executable, whatever the mode it had in the folder
    }
  } catch (err) {
    revert(JSON.parse(fs.readFileSync(journalFile, 'utf8')), base);
    dropJournal(home, journalFile);
    throw new Error(`nothing imported: ${err.message}`);
  }
  return { applied: true, preset: plan.preset, features: plan.features, notInstalled: plan.notInstalled, journal: journalFile };
}

function revert(entry, base) {
  let removed = 0;
  for (const p of entry.created) {
    if (fs.existsSync(p)) {
      fs.rmSync(p, { force: true });
      removed += 1;
    }
  }
  let restored = 0;
  for (const r of entry.replaced) {
    fs.mkdirSync(path.dirname(r.path), { recursive: true });
    fs.writeFileSync(r.path, Buffer.from(r.b64, 'base64'));
    restored += 1;
  }
  // the folders the removals left empty, deepest first, up to (never including) the config folder
  for (const p of entry.created) {
    for (let d = path.dirname(p); within(base, d); d = path.dirname(d)) {
      if (!fs.existsSync(d)) continue;
      if (!fs.statSync(d).isDirectory()) break;
      if (fs.readdirSync(d).length === 0) fs.rmdirSync(d);
      else break;
    }
  }
  return { removed, restored };
}

/** Removes a journal entry, and the journal folder when it was the last one. */
function dropJournal(home, file) {
  fs.rmSync(file, { force: true });
  const dir = journalDir(home);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}

/** The newest import that has not been undone, or null. */
export function lastImport(home) {
  const dir = journalDir(home);
  if (!fs.existsSync(dir)) return null;
  const names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
  if (names.length === 0) return null;
  const file = path.join(dir, names.at(-1));
  return { file, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
}

/** Puts back what the newest import replaced and removes what it added. Returns { undone, preset, removed, restored } or { undone: false, nothing }. */
export function undoImport({ home, apply = false }) {
  const last = lastImport(home);
  if (!last) return { undone: false, nothing: 'there is no import to undo' };
  if (!apply) return { undone: false, preset: last.preset, at: last.at, wouldRemove: last.created.length, wouldRestore: last.replaced.length };
  const base = configDir(home);
  for (const p of [...last.created, ...last.replaced.map((r) => r.path)]) if (!within(base, p)) throw new Error(`the journal names ${p}, which is outside ${base}; nothing was changed`);
  const { removed, restored } = revert(last, base);
  dropJournal(home, last.file);
  return { undone: true, preset: last.preset, removed, restored };
}
