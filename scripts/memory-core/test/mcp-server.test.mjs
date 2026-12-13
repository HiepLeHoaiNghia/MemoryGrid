// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 5, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// The MCP server as a real child process speaking JSON-RPC over stdio, the way an agent host runs it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mcp-server.mjs');

function start(vault, data) {
  const child = spawn(process.execPath, ['--no-warnings', SERVER], { env: { ...process.env, MG_MEMORY_VAULT: vault, MG_MEMORY_DATA: data, MG_MEMORY_EMBED_MODEL: '', MG_MEMORY_VAULTS_FILE: path.join(path.dirname(data), 'no-vaults.yaml') }, stdio: ['pipe', 'pipe', 'inherit'] }); // plan-exempt — plans/ms-261201-engine-public-ready/plan.md: a file that does not exist, so the person's own vaults.yaml cannot reach a test
  const rl = readline.createInterface({ input: child.stdout });
  const waiting = new Map();
  rl.on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); waiting.delete(m.id); });
  let n = 0;
  const call = (method, params) => new Promise((resolve) => { const id = ++n; waiting.set(id, resolve); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  const tool = async (name, args) => (await call('tools/call', { name, arguments: args })).result;
  return { call, tool, notify: (method) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`), stop: () => new Promise((r) => { child.on('exit', r); child.stdin.end(); }) };
}

function fixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-mcp-'));
  const vault = path.join(tmp, 'vault');
  fs.mkdirSync(path.join(vault, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(vault, 'notes/alpha.md'), '# Alpha\n\nHow to deploy the zebra service with a rolling restart.\n');
  fs.writeFileSync(path.join(vault, 'notes/beta.md'), '# Hướng dẫn\n\nCách cài đặt máy chủ và cấu hình tường lửa.\n');
  fs.writeFileSync(path.join(tmp, 'secret.md'), 'outside the vault');
  return { tmp, vault, data: path.join(tmp, 'data'), clean: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

test('a host can initialize, list the four tools and search the vault', async () => {
  const f = fixture();
  const s = start(f.vault, f.data);
  try {
    const init = await s.call('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    assert.equal(init.result.protocolVersion, '2025-03-26');
    assert.ok(init.result.capabilities.tools);
    s.notify('notifications/initialized');
    const list = await s.call('tools/list', {});
    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 49, T137; Phase 50, T139; Phase 53, T148): the server also lists fifteen read and nine write screen tools (mg_*); memory contract v1 is the other eleven, unchanged
    const names = list.result.tools.map((t) => t.name).sort();
    assert.equal(names.filter((n) => n.startsWith('mg_')).length, 26); // plan-exempt — plans/261208-progress-log/plan.md (Phase 1, T164): 24 plus mg_progress and mg_progress_add
    assert.deepEqual(names.filter((n) => !n.startsWith('mg_')), ['knowledge_create', 'knowledge_stale', 'knowledge_verify', 'memory_capabilities', 'memory_capture', 'memory_get', 'memory_kg_add', 'memory_kg_invalidate', 'memory_kg_query', 'memory_reindex', 'memory_search']);
    await s.tool('memory_reindex', { full: true });
    const found = JSON.parse((await s.tool('memory_search', { query: 'zebra' })).content[0].text);
    assert.equal(found[0].path, 'notes/alpha.md');
    const vi = JSON.parse((await s.tool('memory_search', { query: 'cài đặt máy chủ' })).content[0].text);
    assert.equal(vi[0].path, 'notes/beta.md');
  } finally { await s.stop(); f.clean(); }
});

test('memory_get reads a note and refuses a path outside the vault', async () => {
  const f = fixture();
  const s = start(f.vault, f.data);
  try {
    await s.tool('memory_reindex', { full: true });
    assert.match(JSON.parse((await s.tool('memory_get', { path: 'notes/alpha.md' })).content[0].text).content, /zebra/);
    assert.equal(JSON.parse((await s.tool('memory_get', { path: '../secret.md' })).content[0].text), null);
  } finally { await s.stop(); f.clean(); }
});

// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (the engine's tests must not read the configuration of whoever runs them; found by the clean-install trial of 2026-12-04).
test('the fixture vault is used even when the person has a vaults.yaml of their own: the tests do not read the configuration of whoever runs them', async () => {
  const f = fixture();
  const decoy = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-decoy-'));
  fs.mkdirSync(path.join(decoy, 'memorygrid'), { recursive: true });
  fs.mkdirSync(path.join(decoy, 'their-notes'));
  fs.writeFileSync(path.join(decoy, 'their-notes/theirs.md'), '# Theirs\n\nA note of the person who runs the tests: the zebra is not here.\n');
  fs.writeFileSync(path.join(decoy, 'memorygrid', 'vaults.yaml'), `vaults:\n  - name: theirs\n    path: ${path.join(decoy, 'their-notes')}\n`);
  const saved = { xdg: process.env.XDG_CONFIG_HOME, file: process.env.MG_MEMORY_VAULTS_FILE };
  process.env.XDG_CONFIG_HOME = decoy; // what `start` spreads into the server's environment: a person's own configuration
  delete process.env.MG_MEMORY_VAULTS_FILE;
  const s = start(f.vault, f.data);
  try {
    await s.tool('memory_reindex', { full: true });
    const found = JSON.parse((await s.tool('memory_search', { query: 'zebra' })).content[0].text);
    assert.equal(found[0]?.path, 'notes/alpha.md', 'the note of the fixture, with no vault name in front: their vaults.yaml was not read');
    assert.ok(!found.some((r) => r.path.startsWith('theirs/')));
  } finally {
    await s.stop();
    if (saved.xdg === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = saved.xdg;
    if (saved.file !== undefined) process.env.MG_MEMORY_VAULTS_FILE = saved.file;
    f.clean();
    fs.rmSync(decoy, { recursive: true, force: true });
  }
});

test('a bad call is an error result, not a crashed server, and the server keeps answering', async () => {
  const f = fixture();
  const s = start(f.vault, f.data);
  try {
    const empty = await s.tool('memory_search', { query: '   ' });
    assert.equal(empty.isError, true);
    assert.equal((await s.tool('memory_search', { query: 'zebra', limit: 500 })).isError, true);
    assert.equal((await s.tool('no_such_tool', {})).isError, true);
    const unknown = await s.call('no/such/method', {});
    assert.equal(unknown.error.code, -32601);
    assert.equal((await s.tool('memory_capabilities', {})).isError, undefined, 'still alive after the errors');
  } finally { await s.stop(); f.clean(); }
});

test('without a model the server reports keyword-only and a file added later is found after memory_reindex', async () => {
  const f = fixture();
  const s = start(f.vault, f.data);
  try {
    await s.tool('memory_reindex', { full: true });
    const caps = JSON.parse((await s.tool('memory_capabilities', {})).content[0].text);
    assert.deepEqual(caps.capabilities, ['capture', 'kg']);
    assert.equal(caps.contract_version, '1.1');
    fs.writeFileSync(path.join(f.vault, 'notes/new.md'), '# New\n\nplatypus migration checklist\n');
    assert.deepEqual(JSON.parse((await s.tool('memory_search', { query: 'platypus' })).content[0].text), []);
    await s.tool('memory_reindex', {});
    assert.equal(JSON.parse((await s.tool('memory_search', { query: 'platypus' })).content[0].text)[0].path, 'notes/new.md');
  } finally { await s.stop(); f.clean(); }
});

test('memory_capture saves a note that memory_search finds, and the note is a markdown file in the vault', async () => {
  const f = fixture();
  const s = start(f.vault, f.data);
  try {
    await s.tool('memory_reindex', { full: true });
    const saved = JSON.parse((await s.tool('memory_capture', { text: 'The zxqjwvplatypus rollout is on Friday.', source: 'chat:1' })).content[0].text);
    assert.match(saved.path, /^captures\/.+\.md$/);
    assert.ok(fs.existsSync(path.join(f.vault, saved.path)), 'the capture is a real file in the vault');
    const found = JSON.parse((await s.tool('memory_search', { query: 'zxqjwvplatypus' })).content[0].text);
    assert.equal(found[0].path, saved.path);
    assert.equal((await s.tool('memory_capture', { text: '   ' })).isError, true, 'blank text is an error result');
  } finally { await s.stop(); f.clean(); }
});

test('the knowledge graph tools add a fact, answer by date, and end a fact', async () => {
  const f = fixture();
  const s = start(f.vault, f.data);
  try {
    const ok = async (name, args) => JSON.parse((await s.tool(name, args)).content[0].text);
    await ok('memory_kg_add', { subject: 'Max', predicate: 'lives_in', object: 'Hanoi', valid_from: '2023-01-01', valid_to: '2024-06-30' });
    await ok('memory_kg_add', { subject: 'Max', predicate: 'lives_in', object: 'Saigon', valid_from: '2024-07-01' });
    assert.deepEqual((await ok('memory_kg_query', { entity: 'Max', as_of: '2023-06-01' })).facts.map((x) => x.object), ['Hanoi']);
    assert.deepEqual((await ok('memory_kg_query', { entity: 'max', as_of: '2024-08-01' })).facts.map((x) => x.object), ['Saigon']);
    assert.equal((await ok('memory_kg_invalidate', { subject: 'Max', predicate: 'lives_in', object: 'Saigon', ended: '2025-01-01' })).updated, 1);
    assert.deepEqual((await ok('memory_kg_query', { entity: 'Max', as_of: '2025-06-01' })).facts, []);
    assert.equal((await s.tool('memory_kg_add', { subject: 'X', predicate: 'p', object: 'o', valid_from: '2024-13-45' })).isError, true, 'an impossible date is an error result');
  } finally { await s.stop(); f.clean(); }
});

// plan: the plan of 2026-11-29 that retired the old prefer-search gate (Phase 1, approved)
test('initialize carries the guidance: memory_search first, an example, short enough for both hosts, and the old fields are unchanged', async () => {
  const f = fixture();
  const s = start(f.vault, f.data);
  try {
    const init = await s.call('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    const text = init.result.instructions;
    assert.equal(typeof text, 'string');
    // Claude Code keeps the first 2,048 characters, omp the first 4,000: stay well under the smaller one, and put the point at the start.
    assert.ok(text.length <= 1500, `instructions are ${text.length} characters`);
    assert.match(text.slice(0, 200), /memory_search/, 'the point is in the first 200 characters');
    assert.match(text, /Example:/, 'a concrete example');
    assert.match(text, /memory_get/);
    assert.doesNotMatch(text, /block/i, 'it must not say that grep is blocked: a host hook may not be there');
    // a client that ignores the new field still gets what it always got
    assert.equal(init.result.protocolVersion, '2025-03-26');
    assert.deepEqual(init.result.capabilities, { tools: {} });
    assert.equal(init.result.serverInfo.name, 'mg-memory');
  } finally { await s.stop(); f.clean(); }
});

test('the memory_search description says when to use it instead of grep', async () => {
  const f = fixture();
  const s = start(f.vault, f.data);
  try {
    const list = await s.call('tools/list', {});
    const search = list.result.tools.find((t) => t.name === 'memory_search');
    assert.match(search.description, /instead of grep/);
    assert.ok(search.description.length < 600, 'far below the 2,048 characters a host keeps');
  } finally { await s.stop(); f.clean(); }
});

test('server/discover (the probe Claude Code 2.1.285 sends first) gets "method not found", so the host falls back to initialize and sees the instructions', async () => {
  const f = fixture();
  const s = start(f.vault, f.data);
  try {
    const probe = await s.call('server/discover', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } });
    assert.equal(probe.error?.code, -32601);
    assert.equal(probe.result, undefined);
  } finally { await s.stop(); f.clean(); }
});
