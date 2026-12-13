// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 49, threshold T137). living-docs-exempt — test of `mg features show` for the features of an engine.
//
// An engine has no feature.yaml files: its core features come from scripts/memory-core/engine-features.json and have no folder. `mg features show <id>` threw
// ("The \"to\" argument must be of type string. Received null") for every one of them, so the detail of a feature failed on the Features screen of the engine app (0.15.x
// and 0.16.0, measured 2026-12-08 on the installed app: GET /api/features/engine-cli answered that error). The source repository has the folders, so this test builds an engine-shaped root.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MG_ROOT } from '../_root.mjs';

const MG = path.join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');

test('features show answers for a feature of an engine, which has no folder and no file', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-featshow-')));
  try {
    fs.mkdirSync(path.join(root, 'scripts', 'memory-core'), { recursive: true });
    fs.copyFileSync(path.join(MG_ROOT, 'scripts', 'memory-core', 'engine-features.json'), path.join(root, 'scripts', 'memory-core', 'engine-features.json'));
    const home = path.join(root, 'home');
    fs.mkdirSync(home);
    const run = (...args) => spawnSync(process.execPath, [MG, 'features', 'show', 'engine-cli', `--root=${root}`, `--home=${home}`, ...args], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' });
    const json = run('--json');
    assert.equal(json.status, 0, json.stderr);
    const f = JSON.parse(json.stdout);
    assert.equal(f.id, 'engine-cli');
    assert.equal(f.dir, null, 'no folder, said as null and not as a crash');
    assert.equal(f.file, null);
    const text = run();
    assert.equal(text.status, 0, text.stderr);
    assert.match(text.stdout, /engine-cli/);
    assert.match(text.stdout, /\(not declared\)/);
    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, T142): the list said "measurement log broken" for every core feature of an engine, because it looked for a log in a folder that does not exist
    const list = spawnSync(process.execPath, [MG, 'features', 'list', `--root=${root}`, `--home=${home}`, '--json'], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' });
    assert.equal(list.status, 0, list.stderr);
    const rows = JSON.parse(list.stdout).features;
    assert.ok(rows.length > 5);
    for (const r of rows) assert.equal(r.lastEval, null, `${r.id} was never measured; it is not broken`);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
