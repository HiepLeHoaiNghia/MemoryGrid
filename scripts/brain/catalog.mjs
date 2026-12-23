// plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 4, approved: APPROVE: build ms-261203-brain-presets): the catalog that `mg features` and `mg brain` read.
//
// One place that loads everything: the features of the repository and of the person's own folders, the brain presets, the problems found while reading, and one row per feature (with the
// presets that hold it). The commands and the page of features use it, so they cannot disagree.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanFeatures, scanPresets, defaultRoots } from './registry.mjs';
import { rowsOf } from './view.mjs';
import { readLedger } from './eval.mjs';
import { engineFeatures } from '../memory-core/engine-features.mjs';
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The folder under which a person's own features and the state of the brain live. */
export const configDir = (home) => path.join(home, '.config', 'memorygrid');
export const userFeaturesDir = (home) => path.join(configDir(home), 'features');
/** The folder of the person's own brain presets (imported or written by hand), next to their features. */
export const userPresetsDir = (home) => path.join(configDir(home), 'presets');

/** The last line of a feature's measurement log, in the few fields a table shows; null when it was never measured, { broken: true } when the log cannot be read. */
function lastEvalOf(feature) {
  if (!feature || !feature.dir) return null; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, T142): a core feature of an engine has no folder, so no measurement log: "never measured", not "broken"
  let entries;
  try {
    entries = readLedger(feature);
  } catch (err) {
    return { broken: true, error: String(err.message).slice(0, 120) };
  }
  const last = entries.at(-1);
  return last ? { ts: last.ts, mean: last.mean ?? null, pass: Boolean(last.pass), threshold: last.threshold?.value ?? null, valid: last.valid, runs: last.runs } : null;
}

/**
 * The core features of an engine. An engine has no feature.yaml files (docs/ is not shipped), so its core comes from `scripts/memory-core/engine-features.json`, which `mg features notes --write`
 * writes from the declarations of the repository the engine is built from. Used only when the folder holds no core declaration of its own. The same file holds, under `extra`, the features of the
 * presets the engine ships (plan-exempt — plans/261223-public-pm-ready/plan.md, Phase 3): they are off until the preset is loaded. Returns { features, problems }.
 */
export function engineCoreFeatures(root) {
  const file = path.join(root, 'scripts', 'memory-core', 'engine-features.json');
  if (!fs.existsSync(file)) return { features: [], problems: [] };
  try {
    const list = engineFeatures(file);
    const declared = (layer, scope) => (f) => ({
      id: f.id, name: f.name, name_en: f.name_en, plain: f.plain, plain_en: f.plain_en, layer, audience: f.audience ?? [], jobs: f.jobs ?? [], jobs_en: f.jobs_en, requires: f.requires ?? [], // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, 52b2)
      provides: { tools: [], commands: [], hooks: [], skills: f.skills ?? [] }, files: [], implementation: 'node', status: f.status ?? 'draft', scope, dir: null, base: root, file: null, unmanaged: false,
    });
    const features = [...list.features.map(declared('core', 'core')), ...(list.extra ?? []).map(declared('extra', 'preset'))];
    return { features, problems: [] };
  } catch (err) {
    return { features: [], problems: [{ path: file, error: String(err.message) }] };
  }
}

/** { features, presets, problems, rows, roots } for a repository and a home. Nothing is written. */
export function loadCatalog({ root = REPO_ROOT, home = os.homedir(), env = process.env } = {}) {
  const roots = defaultRoots({ repoRoot: root, home, env });
  const scanned = scanFeatures({ roots });
  const core = scanned.features.some((f) => f.scope === 'core') ? { features: [], problems: [] } : engineCoreFeatures(root);
  // the core wins, as in the repository: a feature of the person's with the id of a core feature is refused, and the core stays
  const coreIds = new Set(core.features.map((f) => f.id));
  const refused = scanned.features.filter((f) => coreIds.has(f.id));
  const kept = scanned.features.filter((f) => !coreIds.has(f.id));
  const clashes = refused.map((f) => ({ path: f.file || f.dir, error: `feature id "${f.id}" in ${f.file || f.dir} is already held by the core feature of the engine; the core feature is used and this one is refused` }));
  const features = [...kept, ...core.features].sort((a, b) => a.id.localeCompare(b.id));
  const presets = scanPresets({ roots: [path.join(root, 'scripts', 'brain', 'presets'), userPresetsDir(home)] });
  const byId = new Map(features.map((f) => [f.id, f]));
  const rows = rowsOf({ features, presets: presets.presets }).map((r) => ({ ...r, lastEval: lastEvalOf(byId.get(r.id)) }));
  return { features, presets: presets.presets, problems: [...scanned.problems, ...core.problems, ...clashes, ...presets.problems], rows, roots, skippedRoots: scanned.skippedRoots };
}

/** The rows that pass the filters of `mg features list`. Every filter is optional; they are combined with "and". */
export function filterRows(rows, { audience, scope, layer, status, preset, unmanaged } = {}) {
  return rows.filter((r) => (!audience || r.audience.includes(audience))
    && (!scope || r.scope === scope)
    && (!layer || r.layer === layer)
    && (!status || r.status === status)
    && (!preset || r.layer === 'core' || r.presets.includes(preset))
    && (!unmanaged || r.unmanaged));
}
