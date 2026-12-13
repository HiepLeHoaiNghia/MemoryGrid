// plan: plans/261116-memory-core-followup/plan.md (Phase 5, approved: APPROVE: build 261116-memory-core-followup)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackend } from '../../memory-core/tier0/index.mjs';
import { loadTier0Vectors } from '../lib/tier0-vectors.mjs';
import { settled } from '../../memory-core/conformance/cases.mjs';

test('the vectors a tier-0 backend stored are the ones the calibration tool reads, with cosines against a unit query', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-t0v-'));
  try {
    const root = path.join(tmp, 'v');
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'a.md'), '# A\n\nalpha\n');
    fs.writeFileSync(path.join(root, 'b.md'), '# B\n\nbeta\n');
    const embedder = { model: 'fake', multilingual: true, async embed(texts) { return texts.map((t) => (t.includes('alpha') ? [1, 0] : [0, 1])); } };
    const b = createBackend({ vaultRoot: root, dataDir: path.join(tmp, 'd'), embedder });
    b.reindex({ full: true });
    await settled(b);
    await b.close();
    const v = loadTier0Vectors(path.join(tmp, 'd', 'index.sqlite'), 'fake');
    assert.deepEqual(v.paths, ['a.md', 'b.md']);
    const s = v.scores(Float32Array.from([1, 0]));
    assert.ok(Math.abs(s[0] - 1) < 1e-6 && Math.abs(s[1]) < 1e-6);
    assert.throws(() => loadTier0Vectors(path.join(tmp, 'd', 'index.sqlite'), 'another-model'), /no vectors for model another-model/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
