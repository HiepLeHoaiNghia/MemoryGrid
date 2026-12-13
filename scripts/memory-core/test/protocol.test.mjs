// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, B1 to B3): what the server says about itself must be true and must help a host.
// living-docs-exempt — test of scripts/memory-core/mcp-server.mjs, no docs/features doc tracks it.
//
// Measured 2026-12-01 before the change: initialize answered "2099-01-01" to a client asking for "2099-01-01", no tool carried a title or annotations,
// and the server always reported version 0.1.0.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { handle, toolsFor, negotiateProtocol, readServerVersion, SUPPORTED_PROTOCOLS, SERVER_VERSION, SERVER_INSTRUCTIONS } from '../mcp-server.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const everything = { capture() {}, kg_add() {}, kg_query() {}, kg_invalidate() {}, capabilities: async () => ({}) };
const init = (protocolVersion) => handle(everything, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo: { name: 't', version: '0' } } });

test('the server answers with a protocol version it supports: the requested one when it can, else its newest', async () => {
  for (const v of SUPPORTED_PROTOCOLS) assert.equal((await init(v)).result.protocolVersion, v, `asked for ${v}`);
  for (const v of ['2099-01-01', '1999-12-31', 'latest', '', undefined, 42]) {
    const got = (await init(v)).result.protocolVersion;
    assert.equal(got, SUPPORTED_PROTOCOLS[0], `asked for ${String(v)}: answered with the newest it supports, not a copy of the request`);
    assert.ok(SUPPORTED_PROTOCOLS.includes(got));
  }
  assert.equal(negotiateProtocol('2025-03-26'), '2025-03-26');
});

test('the version the server reports is the released one, read from version.txt or package.json', async () => {
  const fromFile = (() => {
    for (const f of ['version.txt', 'package.json']) {
      try {
        const raw = fs.readFileSync(path.join(ROOT, f), 'utf8').trim();
        return f === 'package.json' ? JSON.parse(raw).version : raw;
      } catch { /* try the next */ }
    }
    return null;
  })();
  assert.match(SERVER_VERSION, /^\d+\.\d+\.\d+/);
  assert.equal(SERVER_VERSION, fromFile);
  assert.equal((await init('2025-06-18')).result.serverInfo.version, SERVER_VERSION);
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-ver-'));
  assert.equal(readServerVersion(root), '0.0.0', 'nothing to read: a visible zero, not a made-up number');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '1.2.3' }));
  assert.equal(readServerVersion(root), '1.2.3');
  fs.writeFileSync(path.join(root, 'version.txt'), '9.8.7\n');
  assert.equal(readServerVersion(root), '9.8.7', 'version.txt wins: release-please updates it, not package.json');
  fs.writeFileSync(path.join(root, 'version.txt'), 'not a version');
  assert.equal(readServerVersion(root), '1.2.3', 'a file that holds no version is skipped');
});

test('every tool has a title and honest annotations: exactly the four readers are read-only, none is destructive', () => {
  const tools = toolsFor(everything);
  assert.equal(tools.length, 8);
  const readers = new Set(['memory_search', 'memory_get', 'memory_capabilities', 'memory_kg_query']);
  for (const t of tools) {
    assert.ok(typeof t.title === 'string' && t.title.length > 0, `${t.name} has a title`);
    assert.equal(typeof t.annotations, 'object', `${t.name} has annotations`);
    assert.equal(t.annotations.readOnlyHint, readers.has(t.name), `${t.name}: readOnlyHint`);
    assert.equal(t.annotations.openWorldHint, false, `${t.name} touches no outside world`);
    if (!readers.has(t.name)) {
      assert.equal(t.annotations.destructiveHint, false, `${t.name} adds or ends, never deletes`);
      assert.equal(typeof t.annotations.idempotentHint, 'boolean', `${t.name} says whether repeating it is safe`);
    }
  }
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  assert.equal(byName.memory_capture.annotations.idempotentHint, true, 'the same text twice is stored once by the tool (capture-guard.test.mjs); the backend itself still keeps two');
  assert.equal(byName.memory_kg_add.annotations.idempotentHint, true, 'the same fact twice is stored once');
});

test('only memory_search is asked to load up front; the others stay deferred under tool search', () => {
  const loud = toolsFor(everything).filter((t) => t._meta?.['anthropic/alwaysLoad'] === true).map((t) => t.name);
  assert.deepEqual(loud, ['memory_search']);
});

test('what a host cuts is kept short enough: instructions under 1,500 characters, every description under 2,048', () => {
  assert.ok(SERVER_INSTRUCTIONS.length < 1500, `${SERVER_INSTRUCTIONS.length} characters`);
  for (const t of toolsFor(everything)) assert.ok(t.description.length < 2048, `${t.name}: ${t.description.length}`);
});
