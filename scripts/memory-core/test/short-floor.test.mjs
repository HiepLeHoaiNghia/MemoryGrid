// plan: plans/261116-memory-core-followup/plan.md (Phase 1, approved: APPROVE: build 261116-memory-core-followup)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackend } from '../tier0/index.mjs';
import { settled } from '../conformance/cases.mjs';
import { ollamaEmbedder } from '../tier0/with-ollama.mjs';

// Query vectors with a chosen cosine to the one document vector [1, 0]: "short" is 0.6 away, "long ..." is 0.6 away too.
const embedder = (extra) => ({
  model: 'fake',
  multilingual: true,
  async embed(texts) {
    return texts.map((t) => (t.includes('\n') ? [1, 0] : [0.6, 0.8]));
  },
  ...extra,
});

async function run(extra, query) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-short-'));
  try {
    const root = path.join(tmp, 'v');
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'a.md'), '# Doc\n\nqqqq wwww eeee\n');
    const b = createBackend({ vaultRoot: root, dataDir: path.join(tmp, 'd'), embedder: embedder(extra) });
    b.reindex({ full: true });
    await settled(b);
    const r = await b.search(query);
    await b.close();
    return r.map((x) => x.path);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

test('a short query uses the lower short-query floor and finds a match by meaning', async () => {
  assert.deepEqual(await run({ minScore: 0.8, minScoreShort: 0.5 }, 'shortword'), ['a.md']);
});

test('a long query with the same similarity is still held to the sentence floor', async () => {
  assert.deepEqual(await run({ minScore: 0.8, minScoreShort: 0.5 }, 'a long question with many words'), []);
});

test('a model with no measured short floor keeps one floor for every query', async () => {
  assert.deepEqual(await run({ minScore: 0.8 }, 'shortword'), []);
});

test('three words still count as short and four do not', async () => {
  assert.deepEqual(await run({ minScore: 0.8, minScoreShort: 0.5 }, 'one two three'), ['a.md']);
  assert.deepEqual(await run({ minScore: 0.8, minScoreShort: 0.5 }, 'one two three four'), []);
});

test('a short query below even the short floor returns nothing', async () => {
  assert.deepEqual(await run({ minScore: 0.8, minScoreShort: 0.7 }, 'shortword'), []);
});

test('no model carries a separate short-query floor: the measured rule found none acceptable on the tier-0 vectors', () => {
  for (const model of ['bge-m3', 'granite-embedding:278m', 'snowflake-arctic-embed2', 'embeddinggemma', 'some-new-model']) {
    assert.equal('minScoreShort' in ollamaEmbedder({ model }), false, `${model} should keep one floor for every query`);
  }
  assert.equal(ollamaEmbedder({ model: 'bge-m3' }).minScore, 0.557);
});
