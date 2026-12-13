// plan: plans/ms-261117-memory-service-scope/plan.md (approved: APPROVE: build ms-261117-memory-service-scope)
//
// The shared service opens its port first and builds the index after. While the first build runs, /health says so and
// memory_search refuses with a reason instead of returning a list that looks like "no note matches".

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHttpServer } from '../http-transport.mjs';
import { handle, createIndexState, buildIndex, gateWhileBuilding } from '../mcp-server.mjs';

function stubBackend({ files = 0, release } = {}) {
  let count = files;
  return {
    indexedFiles: () => count,
    async reindexInSlices({ onSlice }) {
      onSlice({ done: 3, total: 10 });
      await release; // the test decides when the build ends
      onSlice({ done: 10, total: 10 });
      count = 10;
      return { indexed: 10, removed: 0, skipped: 0, duration_ms: 1 };
    },
    async search() { return [{ path: 'a.md', score: 1, snippet: 'x' }]; },
    capabilities() { return { contract_version: '1.0', backend: 'stub', capabilities: [], index_staleness: { pending_files: 0 } }; },
    async close() {},
  };
}

async function start(backend, state) {
  const info = () => ({ ok: state.phase !== 'failed', name: 'mg-memory', version: 'test', index: state.phase, files_done: state.done, files_total: state.total, ...(state.error ? { error: state.error } : {}) });
  const server = createHttpServer({ handle: gateWhileBuilding(state, handle), backend, info });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const health = async () => (await fetch(`${base}/health`)).json();
  const call = async (name, args = {}) => (await (await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  return { health, call, close: () => new Promise((r) => server.close(r)) };
}

test('during a first build /health answers with progress, memory_search refuses with a reason, and it opens when the build ends', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const state = createIndexState();
  const backend = stubBackend({ files: 0, release: gate });
  const svc = await start(backend, state);
  try {
    const building = buildIndex(backend, state);
    const h = await svc.health();
    assert.equal(h.ok, true);
    assert.equal(h.name, 'mg-memory');
    assert.equal(h.index, 'building');
    assert.deepEqual([h.files_done, h.files_total], [3, 10]);

    const refused = await svc.call('memory_search', { query: 'x' });
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /still being built \(3 of 10 files\)/);
    assert.equal((await svc.call('memory_capabilities')).isError, undefined, 'other tools are not gated');

    release();
    await building;
    assert.equal((await svc.health()).index, 'ready');
    const found = await svc.call('memory_search', { query: 'x' });
    assert.equal(found.isError, undefined);
    assert.equal(JSON.parse(found.content[0].text)[0].path, 'a.md');
  } finally { release(); await svc.close(); }
});

test('a restart with an existing index serves searches while it refreshes', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const state = createIndexState();
  const backend = stubBackend({ files: 5000, release: gate });
  const svc = await start(backend, state);
  try {
    const refreshing = buildIndex(backend, state);
    assert.equal((await svc.health()).index, 'refreshing');
    assert.equal((await svc.call('memory_search', { query: 'x' })).isError, undefined);
    release();
    await refreshing;
    assert.equal((await svc.health()).index, 'ready');
  } finally { release(); await svc.close(); }
});

test('a build that throws becomes a failed state with the reason, not a crash, and /health reports ok: false', async () => {
  const state = createIndexState();
  const backend = { ...stubBackend(), async reindexInSlices() { throw new Error('disk full'); } };
  const logs = [];
  await buildIndex(backend, state, (m) => logs.push(m));
  assert.equal(state.phase, 'failed');
  assert.equal(state.error, 'disk full');
  assert.match(logs.join('\n'), /index build failed: disk full/);
  const svc = await start(backend, state);
  try {
    const h = await svc.health();
    assert.equal(h.ok, false);
    assert.equal(h.error, 'disk full');
  } finally { await svc.close(); }
});
