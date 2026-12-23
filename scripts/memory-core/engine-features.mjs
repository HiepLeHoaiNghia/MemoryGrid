// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 17, threshold T24); living-docs-exempt — see the plan
// The core features of the engine, as the catalog of `mg features` reads them (scripts/brain/catalog.mjs). An engine has no feature.yaml files of its own: the list is
// `engine-features.json` next to this file, written by `mg features notes --write` from the core declarations of the repository the engine is built from.
// Read only, and nothing here depends on the vault.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'engine-features.json');

/** `{ count, features: [{ id, name, plain, plain_en, requires }] }`, and `extra` when the file has it (the features of the presets the engine ships, not counted); an error that says what is wrong when the file is missing or not what it should be. */
export function engineFeatures(file = FILE) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    throw new Error(`the list of the engine's features is missing (${path.basename(file)}): ${err.code ?? err.message}`);
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(`${path.basename(file)} is not valid JSON`);
  }
  if (!data || !Array.isArray(data.features) || data.features.some((f) => typeof f?.id !== 'string' || typeof f?.plain_en !== 'string')) {
    throw new Error(`${path.basename(file)} does not hold a list of features with an id and a sentence each`);
  }
  return { count: data.features.length, features: data.features, ...(data.extra ? { extra: data.extra } : {}) };
}
