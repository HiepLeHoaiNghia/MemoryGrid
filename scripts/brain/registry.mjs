// plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 1, approved: APPROVE: build ms-261203-brain-presets): the Registry that finds features and brain presets.
//
// It scans folders for `feature.yaml` and `brain-preset.yaml`. A folder is either a repository root (`kind: repo`: a feature there is core or preset by its `layer`) or a place of
// the person's own (`kind: user`: scope user, outside the checkout, so a `git pull` never touches it). Every file that cannot be read or fails the schema becomes a problem in the
// result; one bad file never stops the scan. A root that does not exist is skipped without an error (the person may not have made it yet).
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { validateFeature, validatePreset, isId } from './schema.mjs';
import { contractToolNames } from '../memory-core/conformance/contract.mjs';

const SKIP = new Set(['node_modules', '.git', '.worktrees']);
const FEATURE_FILE = 'feature.yaml';
const PRESET_FILE = 'brain-preset.yaml';

/** All files called `name` below `dir`, sorted; hidden folders, node_modules and worktrees are not entered. */
function findFiles(dir, name) {
  const found = [];
  (function walk(d) {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch (e) {
      return found.push({ error: `cannot read folder ${d}: ${e.code || e.message}`, path: d });
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name) && !entry.name.startsWith('.')) walk(full);
      } else if (entry.isFile() && entry.name === name) found.push({ path: full });
    }
  })(dir);
  return found;
}

function readYaml(file) {
  try {
    return { value: YAML.parse(fs.readFileSync(file, 'utf8')) };
  } catch (e) {
    return { error: `${file}: not readable as YAML (${String(e.message).split('\n')[0]})` };
  }
}

const rootExists = (dir) => {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
};

/** A folder name made into a feature id, or null when no id can be made of it. */
const idOfFolder = (name) => {
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return isId(id) ? id : null;
};

/** Immediate sub-folders of a user root that hold no `feature.yaml` anywhere: features that exist but were never declared. */
function unmanagedIn(dir, declaredDirs, problems) {
  const out = [];
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || SKIP.has(entry.name) || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if ([...declaredDirs].some((d) => d === full || d.startsWith(`${full}${path.sep}`))) continue;
    const id = idOfFolder(entry.name);
    if (!id) {
      problems.push({ path: full, error: `${full}: the folder name cannot be made into a feature id (3 to 64 characters of letters, digits and hyphens)` });
      continue;
    }
    out.push({ id, name: entry.name, plain: '', layer: 'extra', audience: [], jobs: [], requires: [], provides: { tools: [], commands: [], hooks: [], skills: [] }, files: [], implementation: 'node', status: 'draft', scope: 'user', dir: full, base: full, file: null, unmanaged: true });
  }
  return out;
}

/**
 * Finds the features below `roots` ([{ dir, kind: 'repo' | 'user' }]).
 * Returns { features (sorted by id), problems [{ path, error }], skippedRoots [dir] }.
 * Refused, with a problem each: a file that is unreadable or fails the schema; two features with one id (both are dropped); a user feature whose id a repo feature already holds
 * (the repo wins: a folder on one machine cannot hide a core feature); a user feature that provides a tool name of the engine contract.
 */
export function scanFeatures({ roots, reservedTools = contractToolNames() }) {
  const problems = [];
  const skippedRoots = [];
  const found = [];
  for (const root of roots) {
    if (!rootExists(root.dir)) {
      skippedRoots.push(root.dir);
      continue;
    }
    const declaredDirs = new Set();
    for (const hit of findFiles(root.dir, FEATURE_FILE)) {
      if (hit.error) {
        problems.push({ path: hit.path, error: hit.error });
        continue;
      }
      const { value, error } = readYaml(hit.path);
      if (error) {
        problems.push({ path: hit.path, error });
        continue;
      }
      const checked = validateFeature(value, hit.path);
      if (!checked.ok) {
        for (const e of checked.errors) problems.push({ path: hit.path, error: e });
        continue;
      }
      const scope = root.kind === 'user' ? 'user' : checked.feature.layer === 'core' ? 'core' : 'preset';
      declaredDirs.add(path.dirname(hit.path));
      found.push({ ...checked.feature, scope, dir: path.dirname(hit.path), base: root.kind === 'user' ? path.dirname(hit.path) : root.dir, file: hit.path, unmanaged: false });
    }
    if (root.kind === 'user') found.push(...unmanagedIn(root.dir, declaredDirs, problems));
  }

  const reserved = new Set(reservedTools);
  const byId = new Map();
  for (const f of found) byId.set(f.id, [...(byId.get(f.id) || []), f]);
  const kept = [];
  for (const [id, group] of byId) {
    const repo = group.filter((f) => f.scope !== 'user');
    const user = group.filter((f) => f.scope === 'user');
    if (repo.length > 1 || (repo.length === 0 && user.length > 1)) {
      problems.push({ path: group[0].dir, error: `feature id "${id}" is declared more than once: ${group.map((f) => f.file || f.dir).join(' and ')}; none of them is used` });
      continue;
    }
    if (repo.length === 1) {
      for (const f of user) problems.push({ path: f.file || f.dir, error: `feature id "${id}" in ${f.file || f.dir} is already held by ${repo[0].scope} feature ${repo[0].file}; the repository feature is used and this one is refused` });
      kept.push(repo[0]);
    } else kept.push(user[0]);
  }
  const features = [];
  for (const f of kept) {
    const clash = f.scope === 'user' ? f.provides.tools.filter((t) => reserved.has(t)) : [];
    if (clash.length) {
      problems.push({ path: f.file || f.dir, error: `feature "${f.id}" is a user feature and provides the engine tool ${clash.join(', ')}: the names of the contract belong to the engine` });
      continue;
    }
    features.push(f);
  }
  features.sort((a, b) => a.id.localeCompare(b.id));
  return { features, problems, skippedRoots };
}

/** Finds the brain presets below `roots` (folders). Returns { presets (sorted by id), problems }. A preset id declared twice drops both. */
export function scanPresets({ roots }) {
  const problems = [];
  const found = [];
  for (const dir of roots) {
    if (!rootExists(dir)) continue;
    for (const hit of findFiles(dir, PRESET_FILE)) {
      if (hit.error) {
        problems.push({ path: hit.path, error: hit.error });
        continue;
      }
      const { value, error } = readYaml(hit.path);
      if (error) {
        problems.push({ path: hit.path, error });
        continue;
      }
      const checked = validatePreset(value, hit.path);
      if (!checked.ok) {
        for (const e of checked.errors) problems.push({ path: hit.path, error: e });
        continue;
      }
      found.push({ ...checked.preset, file: hit.path });
    }
  }
  const byId = new Map();
  for (const p of found) byId.set(p.id, [...(byId.get(p.id) || []), p]);
  const presets = [];
  for (const [id, group] of byId) {
    if (group.length > 1) problems.push({ path: group[0].file, error: `brain preset id "${id}" is declared more than once: ${group.map((p) => p.file).join(' and ')}; none of them is used` });
    else presets.push(group[0]);
  }
  presets.sort((a, b) => a.id.localeCompare(b.id));
  return { presets, problems };
}

/** The roots to scan on a machine: the repository, the person's config folder, the vault, and the folders of MG_FEATURES_PATH (separated like PATH). */
export function defaultRoots({ repoRoot, home, vault, env = process.env }) {
  const roots = [];
  if (repoRoot) roots.push({ dir: repoRoot, kind: 'repo' });
  if (home) roots.push({ dir: path.join(home, '.config', 'memorygrid', 'features'), kind: 'user' });
  if (vault) roots.push({ dir: path.join(vault, 'features'), kind: 'user' });
  for (const dir of String(env.MG_FEATURES_PATH || '').split(path.delimiter).filter(Boolean)) roots.push({ dir: path.resolve(dir), kind: 'user' });
  return roots;
}
