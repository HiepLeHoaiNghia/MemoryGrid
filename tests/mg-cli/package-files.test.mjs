// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18, threshold T30); living-docs-exempt — see the plan
// What `npm pack` would put in the package of the engine: the code that runs, the two commands, and nothing of the desktop app or of the tests. It runs in the engine repository
// (where package.json is the engine's: name memorygrid); in the private repository, whose package.json is another one, it stands down.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const npm = spawnSync('npm', ['--version'], { encoding: 'utf8' });
const skip = pkg.name !== 'memorygrid' ? 'the private repository has another package.json' : npm.status !== 0 ? 'npm is not installed' : false;

test('the package has the two commands, only the code that runs, and is small', { skip }, () => {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pack-'));
  try {
    const r = spawnSync('npm', ['pack', '--dry-run', '--json'], { cwd: ROOT, env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const [info] = JSON.parse(r.stdout);
    const files = info.files.map((f) => f.path);
    assert.deepEqual(pkg.bin, { mg: 'scripts/mg-cli/mg.mjs', memorygrid: 'scripts/mg-cli/mg.mjs' });
    for (const need of ['scripts/mg-cli/mg.mjs', 'scripts/mg-cli/commands/setup.mjs', 'scripts/memory-core/serve.mjs', 'scripts/memory-core/engine-features.json', 'package.json', 'LICENSE']) assert.ok(files.includes(need), `${need} is in the package`);
    const unwanted = files.filter((f) => f.startsWith('desktop/') || f.startsWith('tests/') || /(^|\/)tests?\//.test(f) || f.endsWith('.test.mjs') || f.startsWith('.github/'));
    assert.deepEqual(unwanted, [], 'no desktop app, no tests, no workflows in the package');
    assert.ok(info.size < 5 * 1024 * 1024, `${info.size} bytes`);
    assert.ok(fs.statSync(path.join(ROOT, 'scripts/mg-cli/mg.mjs')).isFile());
    assert.match(fs.readFileSync(path.join(ROOT, 'scripts/mg-cli/mg.mjs'), 'utf8'), /^#!\/usr\/bin\/env node/, 'a command file starts with its interpreter line');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
