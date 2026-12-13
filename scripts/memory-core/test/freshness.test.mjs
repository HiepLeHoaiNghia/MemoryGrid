// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C4): a stdio server finds a note written after it started, without an agent calling reindex.
// living-docs-exempt — test of scripts/memory-core/mcp-server.mjs, no docs/features doc tracks it.
//
// Measured 2026-12-01 before the change: a file written after the server started was not found until memory_reindex was called.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createFreshness, withFreshness, callTool, toolsFor, FRESH_BEFORE_TOOLS } from '../mcp-server.mjs';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mcp-server.mjs');

// ---- the server as a host runs it ---------------------------------------------------------------------------------------

function startStdio(vault, data, extraEnv = {}) {
  const child = spawn(process.execPath, ['--no-warnings', SERVER], { env: { ...process.env, MG_MEMORY_VAULT: vault, MG_MEMORY_DATA: data, MG_MEMORY_EMBED_MODEL: '', MG_MEMORY_VAULTS_FILE: path.join(path.dirname(data), 'no-vaults.yaml'), ...extraEnv }, stdio: ['pipe', 'pipe', 'inherit'] }); // plan-exempt — plans/ms-261201-engine-public-ready/plan.md: a file that does not exist, so the person's own vaults.yaml cannot reach a test
  const rl = readline.createInterface({ input: child.stdout });
  const waiting = new Map();
  rl.on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); waiting.delete(m.id); });
  let n = 0;
  const call = (method, params) => new Promise((resolve) => { const id = ++n; waiting.set(id, resolve); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  const search = async (query) => JSON.parse((await call('tools/call', { name: 'memory_search', arguments: { query } })).result.content[0].text).map((r) => r.path);
  return { call, search, stop: () => new Promise((r) => { child.on('exit', r); child.stdin.end(); }) };
}

function vault() {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-fresh-'));
  const root = path.join(tmp, 'vault');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'alpha.md'), '# Alpha\n\nHow to deploy the zebra service.\n');
  return { root, data: path.join(tmp, 'data'), clean: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

test('a note written after the server started is found by the next search, with no reindex call', async () => {
  const v = vault();
  const s = startStdio(v.root, v.data, { MG_MEMORY_REFRESH_MS: '0' });
  try {
    assert.deepEqual(await s.search('zebra'), ['alpha.md']);
    assert.deepEqual(await s.search('quarterly aurochs migration'), [], 'not there yet');
    fs.writeFileSync(path.join(v.root, 'late.md'), '# Late\n\nThe quarterly aurochs migration plan.\n');
    assert.deepEqual(await s.search('quarterly aurochs migration'), ['late.md'], 'found without memory_reindex');
    fs.writeFileSync(path.join(v.root, 'alpha.md'), '# Alpha\n\nHow to deploy the narwhal service.\n');
    assert.deepEqual(await s.search('narwhal'), ['alpha.md'], 'an edit is picked up too');
    assert.deepEqual(await s.search('zebra'), [], 'and the old words are gone');
    fs.rmSync(path.join(v.root, 'late.md'));
    assert.deepEqual(await s.search('aurochs'), [], 'a deleted note is no longer returned');
  } finally { await s.stop(); v.clean(); }
});

test('with the default pause a second search right after the first does not refresh again, so a burst of searches costs one refresh', async () => {
  const v = vault();
  const s = startStdio(v.root, v.data);
  try {
    assert.deepEqual(await s.search('zebra'), ['alpha.md']);
    fs.writeFileSync(path.join(v.root, 'late.md'), '# Late\n\nThe quarterly aurochs migration plan.\n');
    assert.deepEqual(await s.search('aurochs'), [], 'within the pause the new file is not yet seen: the refresh is rationed, not run on every call');
    const r = await s.call('tools/call', { name: 'memory_reindex', arguments: {} });
    assert.ok(!r.result.isError);
    assert.deepEqual(await s.search('aurochs'), ['late.md'], 'the tool still forces one');
  } finally { await s.stop(); v.clean(); }
});

// ---- the rationing, with a clock we control -----------------------------------------------------------------------------

const spyBackend = (log, { fail = false, ms = 0 } = {}) => ({
  reindex: async (a) => { log.push(a); if (ms) await new Promise((r) => setTimeout(r, ms)); if (fail) throw new Error('disk gone'); return { indexed: 0 }; },
  search: async () => [],
  capture: () => ({ id: 'x', path: 'captures/x.md' }),
  get: async () => null,
});

test('a refresh runs at most once in the pause, and the pause counts from the end of the last refresh', async () => {
  let t = 1_000_000;
  const log = [];
  const fresh = createFreshness(spyBackend(log), { minIntervalMs: 5000, now: () => t });
  await fresh();
  assert.equal(log.length, 0, 'the server indexed at start: nothing to do yet');
  t += 4999;
  await fresh();
  assert.equal(log.length, 0, 'still inside the pause');
  t += 2;
  await fresh();
  assert.equal(log.length, 1, 'after the pause, one refresh');
  for (let i = 0; i < 50; i++) await fresh();
  assert.equal(log.length, 1, 'fifty more at the same instant: still one');
  t += 5001;
  await fresh();
  assert.equal(log.length, 2);
});

test('calls that arrive while a refresh runs wait for it instead of starting more', async () => {
  let t = 0;
  const log = [];
  const fresh = createFreshness(spyBackend(log, { ms: 30 }), { minIntervalMs: 0, now: () => t });
  t += 10;
  await Promise.all([fresh(), fresh(), fresh(), fresh()]);
  assert.equal(log.length, 1, 'four callers, one refresh');
});

test('a refresh that fails does not stop the search it was for, and the next call may try again', async () => {
  let t = 0;
  const log = [];
  const fresh = createFreshness(spyBackend(log, { fail: true }), { minIntervalMs: 0, now: () => t });
  t += 1;
  await assert.doesNotReject(fresh());
  t += 1;
  await fresh();
  assert.equal(log.length, 2);
});

test('only a search or a capture makes the index fresh first; a read or a fact does not', async () => {
  assert.deepEqual([...FRESH_BEFORE_TOOLS].sort(), ['memory_capture', 'memory_search']);
  let refreshed = 0;
  const run = withFreshness(async () => ({ jsonrpc: '2.0', id: 1, result: {} }), async () => { refreshed++; });
  for (const name of ['memory_search', 'memory_capture']) await run({}, { method: 'tools/call', params: { name } });
  assert.equal(refreshed, 2);
  for (const name of ['memory_get', 'memory_kg_add', 'memory_kg_query', 'memory_capabilities']) await run({}, { method: 'tools/call', params: { name } });
  await run({}, { method: 'tools/list' });
  assert.equal(refreshed, 2, 'nothing else triggers it');
});

test('memory_reindex no longer offers a full rebuild to an agent, and a full: true that arrives anyway is ignored', async () => {
  const tool = toolsFor({ capture() {}, kg_add() {}, kg_query() {}, kg_invalidate() {} }).find((t) => t.name === 'memory_reindex');
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ['paths']);
  assert.match(tool.description, /Normally not needed/);
  const seen = [];
  await callTool({ reindex: async (a) => { seen.push(a); return {}; } }, 'memory_reindex', { full: true, paths: ['a.md'] });
  assert.deepEqual(seen, [{ paths: ['a.md'] }], 'full never reaches the backend');
  await callTool({ reindex: async (a) => { seen.push(a); return {}; } }, 'memory_reindex', {});
  assert.deepEqual(seen[1], { paths: undefined });
});
