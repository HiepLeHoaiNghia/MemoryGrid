// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from '../lib/tokenize.mjs';
import { Bm25Index } from '../lib/bm25.mjs';

test('Vietnamese words are not split at their diacritics', () => {
  assert.deepEqual(tokenize('Tại sao không tách repo'), ['tại', 'sao', 'không', 'tách', 'repo']);
});

test('composed and decomposed forms of the same word produce the same token', () => {
  const composed = 'ti\u1ebfng';
  const decomposed = 'tie\u0302\u0301ng';
  assert.notEqual(composed, decomposed);
  assert.deepEqual(tokenize(composed), tokenize(decomposed));
});

test('words shorter than three characters are dropped', () => {
  assert.deepEqual(tokenize('a to the AI'), ['the']);
});

test('the document containing the query terms ranks first', () => {
  const idx = new Bm25Index([
    ['docs/a.md', 'guide to sync a private fork with its upstream repository'],
    ['docs/b.md', 'notes about lunch and unrelated gardening topics'],
    ['docs/c.md', 'release checklist for the desktop app'],
  ]);
  const hits = idx.search('sync private fork upstream');
  assert.equal(hits[0].path, 'docs/a.md');
  assert.ok(hits.every((h) => h.score > 0));
});

test('a query that shares no term with the corpus returns nothing', () => {
  const idx = new Bm25Index([['docs/a.md', 'alpha beta gamma']]);
  assert.deepEqual(idx.search('zzzzqqqq'), []);
});

test('a rare term outweighs a common one', () => {
  const idx = new Bm25Index([
    ['common-1.md', 'common words appear in every single file here'],
    ['common-2.md', 'common words appear in every single file there'],
    ['common-3.md', 'common words appear in every single file again'],
    ['rare.md', 'common plus the unusual term quokka'],
  ]);
  assert.equal(idx.search('common quokka')[0].path, 'rare.md');
});

test('Vietnamese queries match Vietnamese documents', () => {
  const idx = new Bm25Index([
    ['vi/a.md', 'cách kéo code mới từ repo gốc về repo private khi fork bị vô hiệu hóa'],
    ['vi/b.md', 'hướng dẫn cài đặt môi trường phát triển trên máy mới'],
  ]);
  assert.equal(idx.search('fork bị vô hiệu hóa')[0].path, 'vi/a.md');
});
