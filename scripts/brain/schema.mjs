// plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 1, approved: APPROVE: build ms-261203-brain-presets): the schema of `feature.yaml` and `brain-preset.yaml`.
//
// A feature declares itself next to its code; a brain preset names the features (and other presets) it holds. Both are checked here, with every problem reported at once, and a field
// the schema does not know is a refusal: a typo (`nmae`) must not pass quietly. Nothing here reads a file: see registry.mjs.
import path from 'node:path';

export const LAYERS = ['core', 'extra'];
export const IMPLEMENTATIONS = ['node', 'rust'];
export const STATUSES = ['draft', 'measuring', 'stable', 'retired'];
/** The version of the file format this engine reads (scripts/brain/FORMAT.md). A file that names no `schema` is version 1. */
export const SCHEMA_VERSION = 1;
export const EVAL_KINDS = ['contract', 'command', 'skill'];
const ID = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
const PROVIDES = ['tools', 'commands', 'hooks', 'skills'];
const FEATURE_KEYS = ['schema', 'id', 'name', 'name_en', 'plain', 'plain_en', 'layer', 'audience', 'jobs', 'jobs_en', 'requires', 'provides', 'files', 'implementation', 'status', 'eval']; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, 52b2): name_en and jobs_en, the English of the name and of the jobs, like plain_en
const EVAL_KEYS = ['kind', 'cases', 'metric', 'threshold', 'baseline'];
const PRESET_KEYS = ['schema', 'id', 'name', 'description', 'extends', 'features'];

export const isId = (value) => typeof value === 'string' && ID.test(value);
const isText = (value, max) => typeof value === 'string' && value.trim() !== '' && value.length <= max;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isDay = (value) => /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(String(value)) && !Number.isNaN(Date.parse(String(value)));
/** A path inside the feature's own folder: relative, no `..`, no drive. */
const isInside = (value) => typeof value === 'string' && value !== '' && !path.isAbsolute(value) && !/^[a-zA-Z]:/.test(value) && !value.split(/[\\/]/).includes('..');

function unknownKeys(obj, allowed, where, errors) {
  for (const key of Object.keys(obj)) if (!allowed.includes(key)) errors.push(`${where}: unknown field "${key}" (known: ${allowed.join(', ')})`);
}

function listOf(obj, key, where, errors, check, what) {
  if (obj[key] === undefined) return [];
  if (!Array.isArray(obj[key])) {
    errors.push(`${where}: "${key}" must be a list`);
    return [];
  }
  const out = [];
  obj[key].forEach((item, i) => {
    if (check(item)) out.push(item);
    else errors.push(`${where}: "${key}"[${i}] must be ${what}`);
  });
  return out;
}

function checkEval(value, where, errors) {
  if (!isObject(value)) {
    errors.push(`${where}: "eval" must be a mapping`);
    return undefined;
  }
  unknownKeys(value, EVAL_KEYS, `${where}.eval`, errors);
  if (!EVAL_KINDS.includes(value.kind)) errors.push(`${where}.eval: "kind" must be one of ${EVAL_KINDS.join(', ')}`);
  for (const key of ['cases', 'metric', 'baseline']) if (value[key] !== undefined && !isText(value[key], 300)) errors.push(`${where}.eval: "${key}" must be a short text`);
  const t = value.threshold;
  if (!isObject(t)) errors.push(`${where}.eval: "threshold" is required and must be a mapping with "value" and "set_at"`);
  else {
    unknownKeys(t, ['value', 'set_at'], `${where}.eval.threshold`, errors);
    if (t.value === undefined || (typeof t.value !== 'number' && !isText(t.value, 100))) errors.push(`${where}.eval.threshold: "value" must be a number or a short text`);
    if (!isDay(t.set_at)) errors.push(`${where}.eval.threshold: "set_at" (a date, written before the first measurement) is required`);
  }
  return value;
}

/** `schema` is optional (absent means 1). It must be a whole number; one above what this engine reads is refused with the reason, not guessed at: a newer file may mean something else. */
function checkSchema(raw, where, errors) {
  if (raw.schema === undefined) return;
  if (typeof raw.schema !== 'number' || !Number.isInteger(raw.schema) || raw.schema < 1) errors.push(`${where}: "schema" must be a whole number from 1 (got ${JSON.stringify(raw.schema)})`);
  else if (raw.schema > SCHEMA_VERSION) errors.push(`${where}: "schema" is ${raw.schema}; this engine reads schema ${SCHEMA_VERSION} and up to it: it needs a newer version of the engine`);
}

/** Checks one parsed `feature.yaml`. Returns { ok, errors, feature } where `feature` carries the defaults (implementation node, status draft). */
export function validateFeature(raw, where = 'feature.yaml') {
  const errors = [];
  if (!isObject(raw)) return { ok: false, errors: [`${where}: must be a mapping`], feature: null };
  unknownKeys(raw, FEATURE_KEYS, where, errors);
  checkSchema(raw, where, errors);
  for (const key of ['id', 'name', 'plain', 'layer']) if (raw[key] === undefined) errors.push(`${where}: missing required field "${key}"`);
  if (raw.id !== undefined && !isId(raw.id)) errors.push(`${where}: "id" must be 3 to 64 characters of lower-case letters, digits and hyphens (got ${JSON.stringify(raw.id)})`);
  if (raw.name !== undefined && !isText(raw.name, 80)) errors.push(`${where}: "name" must be a short text (at most 80 characters)`);
  if (raw.name_en !== undefined && !isText(raw.name_en, 100)) errors.push(`${where}: "name_en" must be a short English text (at most 100 characters)`);
  if (raw.plain !== undefined && !isText(raw.plain, 200)) errors.push(`${where}: "plain" must be one plain sentence of at most 200 characters`);
  if (raw.plain_en !== undefined && !isText(raw.plain_en, 200)) errors.push(`${where}: "plain_en" must be one plain English sentence of at most 200 characters (used only by the engine README)`);
  if (raw.layer !== undefined && !LAYERS.includes(raw.layer)) errors.push(`${where}: "layer" must be one of ${LAYERS.join(', ')}`);
  if (raw.implementation !== undefined && !IMPLEMENTATIONS.includes(raw.implementation)) errors.push(`${where}: "implementation" must be one of ${IMPLEMENTATIONS.join(', ')}`);
  if (raw.status !== undefined && !STATUSES.includes(raw.status)) errors.push(`${where}: "status" must be one of ${STATUSES.join(', ')}`);
  const text = (item) => isText(item, 120);
  const audience = listOf(raw, 'audience', where, errors, text, 'a short text');
  const jobs = listOf(raw, 'jobs', where, errors, text, 'a short text');
  const jobsEn = listOf(raw, 'jobs_en', where, errors, (item) => isText(item, 200), 'a short English text');
  if (raw.jobs_en !== undefined && jobsEn.length !== jobs.length) errors.push(`${where}: "jobs_en" must have as many lines as "jobs" (${jobs.length}), each the English of the line at the same place`);
  const requires = listOf(raw, 'requires', where, errors, isId, 'a feature id');
  const files = listOf(raw, 'files', where, errors, isInside, 'a relative path that stays inside its base (the repository root for a repository feature, the feature folder for a user feature)');
  const provides = {};
  if (raw.provides !== undefined) {
    if (!isObject(raw.provides)) errors.push(`${where}: "provides" must be a mapping`);
    else {
      unknownKeys(raw.provides, PROVIDES, `${where}.provides`, errors);
      for (const key of PROVIDES) provides[key] = listOf(raw.provides, key, `${where}.provides`, errors, text, 'a short text');
    }
  }
  for (const key of PROVIDES) provides[key] ||= [];
  const evalBlock = raw.eval === undefined ? undefined : checkEval(raw.eval, where, errors);
  if (errors.length) return { ok: false, errors, feature: null };
  return {
    ok: true,
    errors: [],
    feature: { id: raw.id, name: raw.name, ...(raw.name_en ? { name_en: raw.name_en } : {}), plain: raw.plain, ...(raw.plain_en ? { plain_en: raw.plain_en } : {}), layer: raw.layer, audience, jobs, ...(jobsEn.length ? { jobs_en: jobsEn } : {}), requires, provides, files, implementation: raw.implementation ?? 'node', status: raw.status ?? 'draft', ...(evalBlock ? { eval: evalBlock } : {}) },
  };
}

/** Checks one parsed `brain-preset.yaml`. Returns { ok, errors, preset }. */
export function validatePreset(raw, where = 'brain-preset.yaml') {
  const errors = [];
  if (!isObject(raw)) return { ok: false, errors: [`${where}: must be a mapping`], preset: null };
  unknownKeys(raw, PRESET_KEYS, where, errors);
  checkSchema(raw, where, errors);
  for (const key of ['id', 'name']) if (raw[key] === undefined) errors.push(`${where}: missing required field "${key}"`);
  if (raw.id !== undefined && !isId(raw.id)) errors.push(`${where}: "id" must be 3 to 64 characters of lower-case letters, digits and hyphens (got ${JSON.stringify(raw.id)})`);
  if (raw.name !== undefined && !isText(raw.name, 80)) errors.push(`${where}: "name" must be a short text (at most 80 characters)`);
  if (raw.description !== undefined && !isText(raw.description, 300)) errors.push(`${where}: "description" must be a short text`);
  const extendsList = listOf(raw, 'extends', where, errors, isId, 'a preset id');
  const features = listOf(raw, 'features', where, errors, isId, 'a feature id');
  if (errors.length) return { ok: false, errors, preset: null };
  return { ok: true, errors: [], preset: { id: raw.id, name: raw.name, description: raw.description ?? '', extends: extendsList, features } };
}
