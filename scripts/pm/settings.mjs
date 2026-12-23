// plan: plans/261219-pm-preset/plan.md (Phase 5) and plans/261220-pm-workflow/plan.md (Phase 1)
// living-docs-exempt — module of the pm-portfolio-digest feature, documented in docs/features/pm/pm-portfolio-digest/feature.md.
//
// The few settings that are not about tickets: how many days of silence in the progress log make a project "quiet", and when the ticket data counts as old or dead. They are
// declared by the PM through the agent (`pm_settings_set`) and kept in `projects/00-pm-settings.json`. Everything about what a status MEANS, how long a ticket may sit in a
// stage and when a project is green, amber or red is the workflow (`workflow.mjs`, `projects/00-pm-workflow.json`), proposed and saved as versions. A missing file means the
// defaults below; a broken file is reported and the defaults apply, never a crash.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const SETTINGS_FILE = path.join('projects', '00-pm-settings.json');
export const DEFAULT_LIMITS = { progressQuietDays: 7, dataStaleHours: 48, dataDeadDays: 7 };
const LIMIT_MAX = { progressQuietDays: 365, dataStaleHours: 8760, dataDeadDays: 365 };
export const LIMIT_KEYS = Object.keys(DEFAULT_LIMITS);
const okInt = (key, v) => Number.isInteger(v) && v >= 1 && v <= LIMIT_MAX[key];

/** What the file declares, as `{ raw, problems }`. `raw` is null when it cannot be read as one JSON object. */
function readDeclared(root) {
  const file = path.join(root, SETTINGS_FILE);
  if (!existsSync(file)) return { raw: { limits: {} }, problems: [] };
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    return { raw: null, problems: [`${SETTINGS_FILE} is not valid JSON (${err.message.slice(0, 80)}): the defaults apply until it is fixed`] };
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return { raw: null, problems: [`${SETTINGS_FILE} must hold one JSON object`] };
  const problems = [];
  const raw = { limits: {} };
  for (const k of Object.keys(data)) {
    if (k === 'statusClasses') problems.push(`${SETTINGS_FILE}: "statusClasses" is ignored: what a status means now lives in the workflow (${'projects/00-pm-workflow.json'}, propose and save it with the agent)`);
    else if (k !== 'limits') problems.push(`${SETTINGS_FILE}: unknown key "${k}" ignored`);
  }
  for (const [key, v] of Object.entries(data.limits ?? {})) {
    if (!LIMIT_KEYS.includes(key) || !okInt(key, v)) problems.push(`${SETTINGS_FILE}: limit "${key}" must be one of ${LIMIT_KEYS.join(', ')} with a whole number between 1 and ${LIMIT_MAX[key] ?? 365}`);
    else raw.limits[key] = v;
  }
  return { raw, problems };
}

/** The defaults with the PM's declarations on top. Never throws. */
export function loadSettings(root) {
  const { raw, problems } = readDeclared(root);
  return { limits: { ...DEFAULT_LIMITS, ...(raw?.limits ?? {}) }, declared: raw ?? { limits: {} }, problems, file: SETTINGS_FILE };
}

export function setLimit(root, key, value) {
  if (!LIMIT_KEYS.includes(key)) throw new Error(`limit must be one of: ${LIMIT_KEYS.join(', ')}`);
  if (!okInt(key, value)) throw new Error(`${key} must be a whole number between 1 and ${LIMIT_MAX[key]}`);
  if (!existsSync(path.join(root, 'projects'))) throw new Error('no vault here: there is no projects/ folder to keep the settings in');
  const { raw, problems } = readDeclared(root);
  if (raw === null) throw new Error(`${problems[0]}; nothing was changed`);
  const limits = Object.fromEntries(Object.entries({ ...raw.limits, [key]: value }).sort(([a], [b]) => (a < b ? -1 : 1)));
  const file = path.join(root, SETTINGS_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ limits }, null, 2)}\n`);
  return loadSettings(root);
}
