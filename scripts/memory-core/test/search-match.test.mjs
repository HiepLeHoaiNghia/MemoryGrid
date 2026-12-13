// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C2): how a result matched, on a scale that means the same in every search mode.
// living-docs-exempt — test of scripts/memory-core/search-match.mjs, no docs/features doc tracks it.
//
// Measured 2026-12-01 before the change: the score was 2.81 in keyword mode and 0.016 to 0.033 in hybrid mode; a result said nothing an agent could compare.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describeMatch, describeMatches } from '../search-match.mjs';
import { createBackend } from '../tier0/index.mjs';
import { callTool } from '../mcp-server.mjs';

test('words found in the path or snippet give match "words" and the share of the query found; none found gives "meaning"', () => {
  const r = { path: 'notes/wallet.md', snippet: 'The e-wallet top-up limit is decided here.' };
  assert.deepEqual(describeMatch('wallet top-up limit', r), { match: 'words', coverage: 1 });
  assert.deepEqual(describeMatch('wallet refund policy', r), { match: 'words', coverage: 0.33 }, 'one of three words');
  assert.deepEqual(describeMatch('reimbursement procedure', r), { match: 'meaning', coverage: 0 }, 'found by meaning: none of the words is there');
});

test('it works on Vietnamese with its diacritics, and counts a word of the path', () => {
  const r = { path: 'notes/ví-điện-tử.md', snippet: 'Hạn mức nạp mỗi ngày là 5 triệu.' };
  assert.deepEqual(describeMatch('hạn mức nạp', r), { match: 'words', coverage: 1 });
  assert.equal(describeMatch('điện tử', r).coverage, 1);
  assert.equal(describeMatch('máy chủ', r).match, 'meaning');
});

test('words under three letters are not counted, and a query with no countable word has coverage null instead of a made-up number', () => {
  const r = { path: 'a.md', snippet: 'to be or not to be' };
  assert.deepEqual(describeMatch('to be', r), { match: 'words', coverage: null });
  assert.equal(describeMatch('', r).coverage, null);
  assert.equal(describeMatch('to be wallet', { path: 'a.md', snippet: 'wallet' }).coverage, 1, 'only "wallet" counts, and it is there');
});

test('the score is left as it is, the two fields are added, and a result list that is not a list is returned untouched', () => {
  const out = describeMatches('zebra deploy', [{ path: 'a.md', score: 2.81, snippet: 'deploy the zebra' }, { path: 'b.md', score: 0.016, snippet: 'rolling restart' }]);
  assert.deepEqual(out.map((r) => [r.path, r.score, r.match, r.coverage]), [['a.md', 2.81, 'words', 1], ['b.md', 0.016, 'meaning', 0]]);
  assert.equal(describeMatches('x', null), null);
});

test('through the tool: a real search carries match and coverage next to path, score and snippet', async () => {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-match-'));
  const root = path.join(tmp, 'vault');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'wallet.md'), '# Wallet rule\n\nThe e-wallet top-up limit is decided here. Quy tắc ví điện tử: hạn mức nạp mỗi ngày.\n');
  const backend = createBackend({ vaultRoot: root, dataDir: path.join(tmp, 'data') });
  await backend.reindex({ full: true });
  try {
    const r = await callTool(backend, 'memory_search', { query: 'wallet top-up limit' });
    const [hit] = JSON.parse(r.content[0].text);
    assert.deepEqual(Object.keys(hit).sort(), ['coverage', 'match', 'path', 'score', 'snippet']);
    assert.deepEqual([hit.path, hit.match, hit.coverage], ['wallet.md', 'words', 1]);
    assert.equal(typeof hit.score, 'number');
  } finally { await backend.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
