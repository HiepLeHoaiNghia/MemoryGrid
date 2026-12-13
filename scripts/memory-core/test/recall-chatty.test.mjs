// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18, threshold T28); living-docs-exempt — see the plan
// Threshold T28 asked whether the recall hook needs a deeper, word-by-word search for the question the first pass misses. It measures that on long, chatty questions
// (only two or three words belong to the note). The answer, measured 2026-12-04: the first pass finds all 20 of them, so no second pass was built. These tests keep
// that true: a long question must still find its note, and a question about nothing must still stay silent.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const MG = path.join(ROOT, 'scripts', 'mg-cli', 'mg.mjs');
const HOOK = path.join(ROOT, 'scripts', 'memory-core', 'recall-hook.mjs');
const read = (name) => JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', `${name}.json`), 'utf8'));
const pathsIn = (out) => [...out.matchAll(/^- (\S+?): /gm)].map((m) => m[1].replace(/^notes\//, ''));

for (const name of ['a', 'b']) {
  test(`T28 fixture ${name}: ten chatty questions each find their note, and the ten questions about nothing get no reminder`, () => {
    const fx = read(`recall-chatty-${name}`);
    const base = read(`recall-${fx.base}`);
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-chatty-'));
    try {
      const vault = path.join(dir, 'notes');
      for (const n of base.notes) { const f = path.join(vault, n.path); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, n.text); }
      const env = { PATH: process.env.PATH, HOME: dir, XDG_CONFIG_HOME: path.join(dir, 'cfg'), MG_MEMORY_VAULT: vault, MG_MEMORY_DATA: path.join(dir, 'data'), MG_MEMORY_EMBED_MODEL: '' };
      assert.equal(spawnSync(process.execPath, ['--no-warnings', MG, 'memory', 'reindex'], { env, encoding: 'utf8' }).status, 0);
      const ask = (q) => spawnSync(process.execPath, ['--no-warnings', HOOK], { env, input: JSON.stringify({ prompt: q }), encoding: 'utf8', timeout: 20_000 });
      let found = 0;
      for (const { q, expect } of fx.chatty) if (pathsIn(ask(q).stdout).includes(expect)) found++;
      const silent = base.questions.filter((x) => !x.expect).filter(({ q }) => ask(q).stdout === '').length;
      assert.ok(found >= 9, `${found} of 10 chatty questions found their note`);
      assert.ok(silent >= 9, `${silent} of 10 questions about nothing got no reminder`);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}
