// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, E1): one minimum Node, and every place that names it agrees.
// living-docs-exempt — test of scripts/memory-core/node-min.mjs, no docs/features doc tracks it.
//
// Before: the installer asked for Node 24, a script comment said 22.5, the README said nothing, and measured truth was 22.16.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIN_NODE_TEXT, nodeTooOld, explainSqliteError } from '../node-min.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
// The engine ships these two under their release names; the private repo keeps them where the export tool reads them.
const readFirst = (...rels) => read(rels.find((r) => fs.existsSync(path.join(ROOT, r))));

test('the minimum is the measured one: 22.13 to 22.15 are too old (no FTS5), 22.16 and 24 are not', () => {
  assert.equal(MIN_NODE_TEXT, '22.16');
  for (const v of ['20.11.0', '22.5.0', '22.12.0', '22.15.9']) assert.equal(nodeTooOld(v), true, v);
  for (const v of ['22.16.0', '22.22.0', '24.0.0', '25.1.0']) assert.equal(nodeTooOld(v), false, v);
});

test('every file that names the minimum names the same one', () => {
  const full = `${MIN_NODE_TEXT}.0`;
  assert.match(read('scripts/setup/install-memory-service.sh'), new RegExp(`MIN_NODE="${full.replaceAll('.', '\\.')}"`));
  assert.match(read('scripts/mcp/run-memory-mcp-http.sh'), new RegExp(`Node ${MIN_NODE_TEXT.replace('.', '\\.')}`));
  assert.doesNotMatch(read('scripts/mcp/run-memory-mcp-http.sh'), /22\.5/);
  assert.doesNotMatch(read('scripts/setup/install-memory-service.sh'), /Node 24/);
  const engine = JSON.parse(readFirst('scripts/engine-export/engine-release/package.json', 'package.json'));
  assert.equal(engine.engines.node, `>=${full}`);
  assert.match(readFirst('scripts/engine-export/README.engine.md', 'README.md'), new RegExp(`Node ${MIN_NODE_TEXT.replace('.', '\\.')}`));
});

test('a Node whose SQLite has no FTS5 gets a sentence a person can act on; any other error is left alone', () => {
  const e = explainSqliteError(new Error('no such module: fts5'), '22.14.0');
  assert.match(e.message, /22\.14\.0.*without FTS5.*Node 22\.16 or newer/);
  assert.equal(e.cause.message, 'no such module: fts5');
  const other = new Error('database is locked');
  assert.equal(explainSqliteError(other), other);
});
