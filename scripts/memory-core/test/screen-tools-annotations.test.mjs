// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 2, annotations of the 26 screen tools). living-docs-exempt — test of scripts/memory-core/screen-tools.mjs.
//
// Measured on 2026-12-12 over MCP: 0 of the 26 `mg_*` screen tools carried `annotations` (the 11 memory tools all did, and so did all 16 tools of Basic Memory), so a host could not tell
// the 16 that only read from the 10 that change things except by parsing the description. The hints are claims, so each one below was checked by running the command it describes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SCREEN_TOOL_DEFS } from '../screen-tools.mjs';
import { toolsFor } from '../mcp-server.mjs';

const WRITES = ['mg_review_renew', 'mg_review_undo', 'mg_brain_preset_add', 'mg_brain_preset_remove', 'mg_brain_undo', 'mg_import', 'mg_source_map', 'mg_features_add', 'mg_skill_eval', 'mg_progress_add'];
// Repeating the call leaves the same state: checked by running it twice (renew sets the date again; review --undo the second time says there is nothing to undo; a preset already loaded or not loaded is refused).
const IDEMPOTENT = ['mg_review_renew', 'mg_review_undo', 'mg_brain_preset_add', 'mg_brain_preset_remove'];

test('every one of the 26 screen tools carries annotations, and the 16 readers say they only read', () => {
  assert.equal(SCREEN_TOOL_DEFS.length, 26);
  const readers = SCREEN_TOOL_DEFS.filter((t) => !WRITES.includes(t.name));
  assert.equal(readers.length, 16);
  for (const t of SCREEN_TOOL_DEFS) assert.equal(typeof t.annotations, 'object', `${t.name} has annotations`);
  for (const t of readers) {
    assert.deepEqual(t.annotations, { readOnlyHint: true, openWorldHint: false }, `${t.name} only reads and touches no outside world`);
    assert.match(t.description, /^Read only\. Changes nothing\./, `${t.name}: the words and the hint agree`);
  }
});

test('the 10 tools that change things are not read-only, delete nothing, and say whether repeating them is safe', () => {
  const writers = SCREEN_TOOL_DEFS.filter((t) => WRITES.includes(t.name));
  assert.equal(writers.length, 10);
  for (const t of writers) {
    assert.equal(t.annotations.readOnlyHint, false, `${t.name}: readOnlyHint`);
    assert.equal(t.annotations.destructiveHint, false, `${t.name} previews first, needs the owner's switch, and deletes nothing`);
    assert.equal(typeof t.annotations.idempotentHint, 'boolean', `${t.name}: idempotentHint`);
    assert.equal(t.annotations.idempotentHint, IDEMPOTENT.includes(t.name), `${t.name}: idempotentHint is claimed only where it was checked`);
    assert.equal(t.annotations.openWorldHint, t.name === 'mg_skill_eval', `${t.name}: only the skill measurement reaches a model outside the vault`);
    assert.match(t.description, /^Can change things, but only after a preview\./, `${t.name}: the words and the hint agree`);
  }
});

test('mg_brain_undo is not idempotent: a second call undoes an older change (measured)', () => {
  assert.equal(SCREEN_TOOL_DEFS.find((t) => t.name === 'mg_brain_undo').annotations.idempotentHint, false);
});

test('the hints do not bloat the tool list: all 37 tools stay under 29,700 characters (31,000 as the probe counts them, 28,791 before the annotations)', () => {
  const core = toolsFor({ capture() {}, kg_add() {}, kg_query() {}, kg_invalidate() {}, knowledge_create() {}, knowledge_verify() {}, knowledge_stale() {}, learned_add() {} });
  const all = [...core, ...SCREEN_TOOL_DEFS];
  assert.equal(all.length, 37);
  assert.ok(JSON.stringify(all).length <= 29_700, `${JSON.stringify(all).length} characters`);
});
