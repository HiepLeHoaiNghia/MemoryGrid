// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 3/5, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// The Ollama embedder against a local stand-in server, so the tests need neither Ollama nor a model.

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { MODELS, ollamaEmbedder } from '../tier0/with-ollama.mjs';

function server(handler) {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => handler(JSON.parse(body || '{}'), res));
    });
    s.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${s.address().port}`, close: () => new Promise((r) => s.close(r)) }));
  });
}

test('the embedder sends the model and the texts and returns one vector per text', async () => {
  let seen;
  const s = await server((req, res) => { seen = req; res.end(JSON.stringify({ embeddings: req.input.map((t) => [t.length, 1]) })); });
  try {
    const e = ollamaEmbedder({ model: 'bge-m3', url: s.url });
    assert.deepEqual(await e.embed(['ab', 'abcd']), [[2, 1], [4, 1]]);
    assert.equal(seen.model, 'bge-m3');
    assert.deepEqual(seen.input, ['ab', 'abcd']);
  } finally { await s.close(); }
});

test('a server error or a wrong number of vectors is an error, never silently short results', async () => {
  const failing = await server((req, res) => { res.statusCode = 500; res.end('model not found'); });
  const short = await server((req, res) => res.end(JSON.stringify({ embeddings: [[1]] })));
  try {
    await assert.rejects(ollamaEmbedder({ model: 'x', url: failing.url }).embed(['a']), /HTTP 500/);
    await assert.rejects(ollamaEmbedder({ model: 'x', url: short.url }).embed(['a', 'b']), /unexpected response/);
  } finally { await failing.close(); await short.close(); }
});

test('a measured model carries its calibrated floor; an unmeasured one carries none rather than a guess', () => {
  const known = ollamaEmbedder({ model: 'bge-m3' });
  assert.equal(known.minScore, MODELS['bge-m3'].minScore);
  assert.equal(known.multilingual, true);
  const unknown = ollamaEmbedder({ model: 'some-new-model' });
  assert.equal('minScore' in unknown, false);
  assert.equal(unknown.multilingual, false);
});
