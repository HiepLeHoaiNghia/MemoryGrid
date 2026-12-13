// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rrf, createBackends } from '../lib/backends.mjs';
import { buildDense, normalize } from '../lib/vectors.mjs';
import { loadCorpus } from '../lib/corpus.mjs';

function stub(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => handler(JSON.parse(body || '{}'), req, res));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

// A fake embedding model: documents about "alpha" point one way, "beta" the other.
const fakeVec = (text) => (text.includes('alpha') ? [1, 0.1] : text.includes('beta') ? [0.1, 1] : [0.5, 0.5]);
const ollamaStub = () => {
  const calls = { embed: 0, texts: 0 };
  return stub((body, req, res) => {
    calls.embed++;
    calls.texts += body.input.length;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ embeddings: body.input.map(fakeVec) }));
  }).then((s) => ({ ...s, calls }));
};

test('rank fusion puts documents that several systems agree on first', () => {
  assert.deepEqual(rrf([['a', 'b', 'c'], ['c', 'a', 'd']]), ['a', 'c', 'b', 'd']);
});

test('vectors are cached: an unchanged corpus embeds nothing the second time, a changed document embeds once', async () => {
  const ollama = await ollamaStub();
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-eval-cache-'));
  const docs = [
    { path: 'a.md', embedText: 'alpha doc' },
    { path: 'b.md', embedText: 'beta doc' },
  ];
  try {
    const first = await buildDense({ model: 'fake', docs, cacheDir, ollamaUrl: ollama.url });
    assert.equal(first.embedded, 2);
    assert.equal(first.cached, 0);
    const second = await buildDense({ model: 'fake', docs, cacheDir, ollamaUrl: ollama.url });
    assert.equal(second.embedded, 0);
    assert.equal(second.cached, 2);
    const changed = await buildDense({ model: 'fake', docs: [docs[0], { path: 'b.md', embedText: 'beta doc, edited' }], cacheDir, ollamaUrl: ollama.url });
    assert.equal(changed.embedded, 1);
    assert.equal(changed.cached, 1);
    assert.deepEqual(changed.search(normalize(fakeVec('alpha')), 2), ['a.md', 'b.md']);
  } finally {
    ollama.server.close();
  }
});

test('hybrid search fuses the lexical and the dense ranking', async () => {
  const ollama = await ollamaStub();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-eval-root-'));
  fs.writeFileSync(path.join(root, 'a.md'), 'alpha notes about syncing');
  fs.writeFileSync(path.join(root, 'b.md'), 'beta notes about lunch');
  const docs = loadCorpus(root);
  const questions = [{ id: 'q1', text: 'alpha syncing' }];
  try {
    const backends = await createBackends(['bm25', 'dense:fake', 'hybrid:bm25+dense:fake'], {
      docs, questions, ollamaUrl: ollama.url, cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mg-eval-cache-')),
    });
    assert.equal((await backends.get('bm25')(questions[0]))[0], 'a.md');
    assert.equal((await backends.get('dense:fake')(questions[0]))[0], 'a.md');
    assert.equal((await backends.get('hybrid:bm25+dense:fake')(questions[0]))[0], 'a.md');
  } finally {
    ollama.server.close();
  }
});

test('an unknown backend spec is rejected up front', async () => {
  await assert.rejects(() => createBackends(['nope'], { docs: [], questions: [] }), /unknown backend spec: nope/);
});

test('the corpus skips files that are not text of a known kind and files that are too large', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-eval-corpus-'));
  fs.writeFileSync(path.join(root, 'keep.md'), 'hello');
  fs.writeFileSync(path.join(root, 'image.png'), 'binary');
  fs.writeFileSync(path.join(root, 'big.md'), 'x'.repeat(500));
  fs.writeFileSync(path.join(root, 'notes-verify.json'), '{}');
  const paths = loadCorpus(root, { maxBytes: 100 }).map((d) => d.path);
  assert.deepEqual(paths, ['keep.md']);
});
