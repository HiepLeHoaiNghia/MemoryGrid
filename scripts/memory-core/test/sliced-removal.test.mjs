// plan: plans/ms-261117-memory-service-scope/plan.md (Phase 4, approved: APPROVE: build ms-261117-memory-service-scope)
//
// Found when the service was installed on the real vault: an index that held about 10,000 files the vault no longer lists
// dropped them in one transaction, the event loop stood still for minutes, and /health never answered.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackend } from '../tier0/index.mjs';

test('files that leave the vault are dropped in slices, and the event loop keeps turning while they go', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-slrm-'));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-slrm-data-'));
  for (let i = 0; i < 400; i++) fs.writeFileSync(path.join(root, `n${String(i).padStart(3, '0')}.md`), `# Note ${i}\n\nuniqueword${i}\n`);
  const b = createBackend({ vaultRoot: root, dataDir: data });
  try {
    b.reindex({ full: true });
    assert.equal(b.indexedFiles(), 400);
    for (let i = 100; i < 400; i++) fs.rmSync(path.join(root, `n${String(i).padStart(3, '0')}.md`)); // 300 files leave the vault

    let turns = 0, running = true;
    const tick = () => { turns++; if (running) setImmediate(tick); };
    setImmediate(tick);
    const r = await b.reindexInSlices({ sliceSize: 200, removeSliceSize: 50 });
    running = false;

    assert.equal(r.removed, 300);
    assert.equal(b.indexedFiles(), 100);
    // one slice for the 100 files that remain, six for the 300 removals: each slice hands the loop a turn
    assert.ok(turns >= 6, `the loop turned only ${turns} times, so removal was not sliced`);
    assert.equal((await b.search('uniqueword50'))[0].path, 'n050.md');
    assert.deepEqual(await b.search('uniqueword250'), [], 'a removed file cannot be found');
  } finally { await b.close(); fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(data, { recursive: true, force: true }); }
});
