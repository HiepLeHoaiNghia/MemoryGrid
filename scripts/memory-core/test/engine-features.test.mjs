// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 17, threshold T24); living-docs-exempt — see the plan
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { engineFeatures } from '../engine-features.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const MG = path.join(ROOT, 'scripts', 'mg-cli', 'mg.mjs');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ef-'));
const hashDir = (dir) => {
  const h = crypto.createHash('sha256');
  const walk = (d) => { for (const n of fs.readdirSync(d).sort()) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else h.update(`${path.relative(dir, p)}\0`).update(fs.readFileSync(p)); } };
  walk(dir);
  return h.digest('hex');
};

test('the list holds the core features: each with an id, a name, a sentence in both languages, sorted by id', () => {
  const r = engineFeatures();
  assert.equal(r.count, r.features.length);
  assert.ok(r.count >= 1);
  const ids = r.features.map((f) => f.id);
  assert.deepEqual(ids, [...ids].sort());
  assert.equal(new Set(ids).size, ids.length);
  for (const f of r.features) {
    assert.ok(f.name && f.plain && f.plain_en, `${f.id} has name, plain and plain_en`);
    assert.ok(Array.isArray(f.requires));
    for (const need of f.requires) assert.ok(ids.includes(need), `${f.id} needs ${need}, which is not in the list`);
  }
});

test('in the repository the list is exactly what the declarations give; a changed sentence makes it differ', async () => {
  if (!fs.existsSync(path.join(ROOT, 'docs', 'features')) || !fs.existsSync(path.join(ROOT, 'scripts', 'brain', 'notes.mjs'))) return; // the exported engine has no declarations
  const { generateAll, ENGINE_FEATURES_JSON } = await import(pathToFileURL(path.join(ROOT, 'scripts', 'brain', 'notes.mjs')).href);
  const file = path.join(ROOT, ENGINE_FEATURES_JSON);
  assert.equal(fs.readFileSync(file, 'utf8'), generateAll(ROOT)[ENGINE_FEATURES_JSON], 'run `mg features notes --write`');
  const altered = fs.readFileSync(file, 'utf8').replace(/"plain_en": "/, '"plain_en": "CHANGED ');
  assert.notEqual(altered, generateAll(ROOT)[ENGINE_FEATURES_JSON]);
});

test('in the repository the reference table names the same features as the list', () => { // plan-exempt — plans/261216-readme-restructure/plan.md (Phase 1, T7): the table moved from the README to docs/reference.md
  const readme = path.join(ROOT, 'scripts', 'engine-export', 'engine-release', 'readme', 'reference.md');
  if (!fs.existsSync(readme)) return;
  const table = fs.readFileSync(readme, 'utf8').split('<!-- features:begin')[1]?.split('<!-- features:end -->')[0] ?? '';
  const fromReadme = [...table.matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map((m) => m[1]);
  assert.deepEqual(fromReadme, engineFeatures().features.map((f) => f.id));
});

test('a missing file, a file that is not JSON and one of the wrong shape each say what is wrong', () => {
  const dir = tmp();
  try {
    assert.throws(() => engineFeatures(path.join(dir, 'none.json')), /missing .*none\.json/);
    fs.writeFileSync(path.join(dir, 'bad.json'), '{ not json');
    assert.throws(() => engineFeatures(path.join(dir, 'bad.json')), /not valid JSON/);
    fs.writeFileSync(path.join(dir, 'shape.json'), JSON.stringify({ features: [{ id: 'x' }] }));
    assert.throws(() => engineFeatures(path.join(dir, 'shape.json')), /does not hold a list of features/);
    fs.writeFileSync(path.join(dir, 'ok.json'), JSON.stringify({ features: [{ id: 'x', plain_en: 'Does x.', requires: ['y'] }] }));
    assert.deepEqual(engineFeatures(path.join(dir, 'ok.json')), { count: 1, features: [{ id: 'x', plain_en: 'Does x.', requires: ['y'] }] });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('`mg features list --scope core --json` shows the features of this list and changes nothing in a vault or in the home folder', () => {
  const home = tmp();
  const vault = tmp();
  try {
    fs.writeFileSync(path.join(vault, 'a.md'), '# A\n\nhello\n');
    const before = [hashDir(home), hashDir(vault)];
    const env = { PATH: process.env.PATH, HOME: home, MG_MEMORY_VAULT: vault };
    const r = spawnSync(process.execPath, [MG, 'features', 'list', '--scope', 'core', '--json'], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.deepEqual(out.features.map((f) => f.id), engineFeatures().features.map((f) => f.id));
    assert.deepEqual([hashDir(home), hashDir(vault)], before);
  } finally { fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(vault, { recursive: true, force: true }); }
});
