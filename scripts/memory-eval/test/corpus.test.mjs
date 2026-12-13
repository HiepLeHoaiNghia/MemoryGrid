// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadCorpus, excludeFromRoot, isExcluded } from '../lib/corpus.mjs';
import { Bm25Index } from '../lib/bm25.mjs';

const vault = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-eval-vault-'));
  fs.mkdirSync(path.join(root, 'reports'));
  fs.mkdirSync(path.join(root, 'reports-old'));
  fs.writeFileSync(path.join(root, 'answer.md'), 'how to sync a private fork with upstream');
  fs.writeFileSync(path.join(root, 'reports', 'questions.json'), '["how to sync a private fork with upstream"]');
  fs.writeFileSync(path.join(root, 'reports-old', 'note.md'), 'old unrelated note');
  return root;
};

test('absolute and relative targets become corpus-relative; paths outside the corpus are dropped', () => {
  const root = vault();
  const out = excludeFromRoot(root, [path.join(root, 'reports', 'questions.json'), 'reports-old', '../elsewhere/file.json', undefined]);
  assert.deepEqual(out, ['reports/questions.json', 'reports-old']);
});

test('excluding a directory removes what is inside it but not a sibling that shares its prefix', () => {
  assert.equal(isExcluded('reports/a.json', ['reports']), true);
  assert.equal(isExcluded('reports', ['reports']), true);
  assert.equal(isExcluded('reports-old/a.md', ['reports']), false);
});

test('a question set inside the corpus would be found first, so it is kept out when excluded', () => {
  const root = vault();
  const query = 'how to sync a private fork with upstream';
  const rankOf = (docs) => new Bm25Index(docs.map((d) => [d.path, d.text])).search(query).map((h) => h.path);
  // Without the exclusion the file that merely quotes the question competes with the real answer.
  assert.ok(rankOf(loadCorpus(root)).includes('reports/questions.json'));
  const docs = loadCorpus(root, { exclude: excludeFromRoot(root, ['reports/questions.json']) });
  assert.deepEqual(rankOf(docs), ['answer.md']);
  assert.ok(!docs.some((d) => d.path === 'reports/questions.json'));
});
