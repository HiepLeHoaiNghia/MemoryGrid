// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 5): several servers opening one new index at the same time must all start.
// living-docs-exempt — test of scripts/memory-core/tier0/index.mjs, no docs/features doc tracks it.
//
// Measured 2026-12-03 on the code of v0.4.0 and of the first Phase 3/4 build: 8 processes opening one NEW index together, in 42 of 100 tries at least one died with
// "database is locked" (56 of 800 processes). An agent host starts one server per session, so two sessions opening the same vault at once is the ordinary case, not a rare one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const LIB = fileURLToPath(new URL('../tier0/index.mjs', import.meta.url));
const CODE = (vault, data) => `import { createBackend } from ${JSON.stringify(LIB)}; const b = createBackend({ vaultRoot: ${JSON.stringify(vault)}, dataDir: ${JSON.stringify(data)} }); await b.close();`;

function openTogether(n, vault, data) {
  return Promise.all(Array.from({ length: n }, () => new Promise((resolve) => {
    let err = '';
    const c = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', CODE(vault, data)], { stdio: ['ignore', 'ignore', 'pipe'] });
    c.stderr.on('data', (d) => { err += d; });
    c.on('exit', (status) => resolve({ status, err }));
  })));
}

test('8 processes opening one new index at the same time all start, in each of 20 tries (the old code lost one in about 4 tries of 10)', async () => {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-open-'));
  try {
    const vault = path.join(tmp, 'v');
    fs.mkdirSync(vault);
    fs.writeFileSync(path.join(vault, 'a.md'), '# A\n\nzebra\n');
    const failures = [];
    for (let i = 0; i < 20; i++) {
      const results = await openTogether(8, vault, path.join(tmp, `data-${i}`)); // a new, empty index each time: the opening is where the race is
      for (const r of results) if (r.status !== 0) failures.push(`try ${i}: ${r.err.split('\n').find((l) => /Error/.test(l)) ?? `exit ${r.status}`}`);
    }
    assert.deepEqual(failures, []);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
