// plan: plans/261116-memory-core-followup/plan.md (Phase 5, approved: APPROVE: build 261116-memory-core-followup)
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createBackends } from '../lib/backends.mjs';

function server(handler) {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => handler(JSON.parse(body), res));
    });
    s.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${s.address().port}/mcp`, close: () => new Promise((r) => s.close(r)) }));
  });
}
const ctx = { docs: [], questions: [] };

test('the memory-http backend asks memory_search for 50 results and returns their paths in order', async () => {
  let seen;
  const s = await server((msg, res) => { seen = msg; res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify([{ path: 'b.md' }, { path: 'a.md' }]) }] } })); });
  try {
    const b = await createBackends([`memory-http:${s.url}`], ctx);
    assert.deepEqual(await [...b.values()][0]({ text: 'cổng staging' }), ['b.md', 'a.md']);
    assert.equal(seen.params.name, 'memory_search');
    assert.deepEqual(seen.params.arguments, { query: 'cổng staging', limit: 50 });
  } finally { await s.close(); }
});

test('an error result from the service is an error, never an empty answer that would look like "found nothing"', async () => {
  const s = await server((msg, res) => res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: 'query must be a non-empty string' }] } })));
  try {
    const b = await createBackends([`memory-http:${s.url}`], ctx);
    await assert.rejects([...b.values()][0]({ text: 'x' }), /non-empty string/);
  } finally { await s.close(); }
});

test('a service that is not there is an error too', async () => {
  const b = await createBackends(['memory-http:http://127.0.0.1:1/mcp'], ctx);
  await assert.rejects([...b.values()][0]({ text: 'x' }));
});
