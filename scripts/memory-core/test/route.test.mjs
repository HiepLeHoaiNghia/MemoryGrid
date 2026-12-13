// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 3/5, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isIdentifierLookup } from '../tier0/route.mjs';
import { createBackend } from '../tier0/index.mjs';
import { settled } from '../conformance/cases.mjs';

test('an identifier in a short query is a lookup; a question that merely mentions one is not', () => {
  assert.equal(isIdentifierLookup('prefer-grep-search'), true);
  assert.equal(isIdentifierLookup('mg_doctor_check'), true);
  assert.equal(isIdentifierLookup('policy prefer-grep-search'), true);
  assert.equal(isIdentifierLookup('old_value và new_value là payload JSON trước và sau phải không? Tại sao audit log không dùng optimistic log?'), false);
});

test('plain words, however few, are not lookups, so a one-word query can still match by meaning', () => {
  assert.equal(isIdentifierLookup('doctor'), false);
  assert.equal(isIdentifierLookup('cài đặt máy chủ'), false);
  assert.equal(isIdentifierLookup(''), false);
  assert.equal(isIdentifierLookup('   '), false);
});

test('tier-0 answers an identifier lookup from keywords and never calls the embedder for it', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-route-'));
  try {
    const root = path.join(tmp, 'v');
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'a.md'), '# Policy\n\nThe rolling-restart-policy applies to every service.\n');
    fs.writeFileSync(path.join(root, 'b.md'), '# Other\n\nSomething about restarts of services in general.\n');
    const calls = [];
    const embedder = { model: 'fake', multilingual: true, async embed(texts) { calls.push(texts.length === 1 ? texts[0] : `batch:${texts.length}`); return texts.map((t) => [t.length, 1, 0]); } };
    const b = createBackend({ vaultRoot: root, dataDir: path.join(tmp, 'd'), embedder });
    b.reindex({ full: true });
    await settled(b);
    calls.length = 0;
    const r = await b.search('rolling-restart-policy');
    assert.equal(r[0].path, 'a.md');
    assert.deepEqual(calls, [], 'no embedding call for an identifier lookup');
    await b.search('how do restarts work for services');
    assert.deepEqual(calls, ['how do restarts work for services'], 'a question does call the embedder');
    await b.close();
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
