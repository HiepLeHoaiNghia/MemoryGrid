// plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 1, C1 and C2 of reports/threshold.md): the engine contract v1 is frozen.
// living-docs-exempt — test of scripts/memory-core/conformance/contract.mjs; the contract is described in docs/memory-contract.md.
//
// A plan to move the memory core to another language, and presets that add features, both rest on the 11 tools not changing under them. This fails when a tool or a parameter changes,
// so a change of the contract is a decision with a version bump, not a side effect.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TOOLS, OPTIONAL_TOOLS } from '../mcp-server.mjs';
import { contractOf, contractToolNames, CONTRACT_FILE } from '../conformance/contract.mjs';

const snapshot = () => JSON.parse(fs.readFileSync(CONTRACT_FILE, 'utf8'));
const allTools = () => structuredClone([...TOOLS, ...OPTIONAL_TOOLS]);

test('C1: the tools of the engine are exactly the contract v1 (names, parameters, types, enums, defaults, required)', () => {
  assert.deepEqual(contractOf(), snapshot());
  assert.equal(snapshot().version, 1);
  assert.deepEqual(contractToolNames(), ['knowledge_create', 'knowledge_stale', 'knowledge_verify', 'memory_capabilities', 'memory_capture', 'memory_get', 'memory_kg_add', 'memory_kg_invalidate', 'memory_kg_query', 'memory_reindex', 'memory_search']);
});

test('C2: a wording change of a description is not a change of the contract', () => {
  const tools = allTools();
  tools.find((t) => t.name === 'memory_search').description = 'A new sentence that says the same thing in other words.';
  assert.deepEqual(contractOf(tools), snapshot());
});

test('C2: adding a required parameter breaks the contract', () => {
  const tools = allTools();
  const t = tools.find((x) => x.name === 'memory_get');
  t.inputSchema.properties.mode = { type: 'string' };
  t.inputSchema.required = [...(t.inputSchema.required || []), 'mode'];
  assert.notDeepEqual(contractOf(tools), snapshot());
});

test('C2: changing the type of a parameter breaks the contract', () => {
  const tools = allTools();
  tools.find((t) => t.name === 'memory_search').inputSchema.properties.limit.type = 'string';
  assert.notDeepEqual(contractOf(tools), snapshot());
});

test('C2: removing a value of an enum breaks the contract', () => {
  const tools = allTools();
  const kind = tools.find((t) => t.name === 'memory_capture').inputSchema.properties.kind;
  kind.enum = kind.enum.filter((v) => v !== 'decision');
  assert.notDeepEqual(contractOf(tools), snapshot());
});

test('C2: removing a tool breaks the contract', () => {
  assert.notDeepEqual(contractOf(allTools().filter((t) => t.name !== 'knowledge_stale')), snapshot());
});
