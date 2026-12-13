// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 4/6, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// The conformance suite is only worth having if a wrong backend fails it for the right reason. Each mutant below
// wraps the real tier-0 backend with one deliberate contract violation and must fail the case that guards that
// rule. A case that fails because the mutant itself crashed (TypeError) proves nothing, so that is rejected too.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createBackend as tier0 } from '../tier0/index.mjs';
import { CASES } from '../conformance/cases.mjs';
import { runConformance } from '../conformance/run.mjs';

const mutant = (patch) => (opts) => {
  const base = tier0(opts);
  return { ...base, ...patch(base, opts) };
};

const MUTANTS = {
  'search-paths-exist': mutant((b) => ({ search: async (q, o) => [...(await b.search(q, o)), { path: 'ghost/never-existed.md', score: -1, snippet: '' }] })),
  'search-unique-paths': mutant((b) => ({ search: async (q, o) => { const r = await b.search(q, o); return [...r, ...r]; } })),
  'search-limit': mutant((b) => ({ search: (q) => b.search(q, { limit: 10 }) })),
  'search-ordered-best-first': mutant((b) => ({ search: async (q, o) => (await b.search(q, o)).reverse() })),
  'search-nonsense-does-not-throw': mutant((b) => ({ search: async (q, o) => { if (/[()*"]/.test(q)) throw new Error('fts5 syntax error'); return b.search(q, o); } })),
  'search-empty-query': mutant((b) => ({ search: (q, o) => (q.trim() ? b.search(q, o) : b.search('zebra', o)) })),
  'get-rejects-traversal': mutant((b, { vaultRoot }) => ({ get: (p) => { try { return { path: p, content: fs.readFileSync(path.resolve(vaultRoot, p), 'utf8'), mtime: new Date().toISOString() }; } catch { return null; } } })),
  'search-never-returns-deleted-path': mutant((b) => { const cache = new Map(); return { search: async (q, o) => { const k = `${q}|${o?.limit}`; if (!cache.has(k)) cache.set(k, await b.search(q, o)); return cache.get(k); } }; }),
  'reindex-idempotent': mutant((b) => ({ reindex: (o) => { const r = b.reindex(o); return { ...r, indexed: r.indexed + 1 }; } })),
  'capabilities-staleness-honest': mutant((b) => ({ capabilities: () => ({ ...b.capabilities(), index_staleness: { pending_files: 0 } }) })),
  'search-does-not-write': mutant((b, { vaultRoot }) => ({ search: (q, o) => { fs.writeFileSync(path.join(vaultRoot, 'notes/alpha.md'), `${fs.readFileSync(path.join(vaultRoot, 'notes/alpha.md'), 'utf8')} `); return b.search(q, o); } })),
  'search-path-prefix': mutant((b) => ({ search: (q, o) => b.search(q, { limit: o?.limit }) })),
  'search-snippet-length': mutant((b) => ({ search: async (q, o) => (await b.search(q, o)).map((r) => ({ ...r, snippet: 'x'.repeat(401) })) })),
  'capabilities-semantic-declares-model': mutant((b) => ({ capabilities: () => ({ ...b.capabilities(), capabilities: ['semantic'] }) })),
  'rebuild-equivalence': mutant((b, opts) => ({ reindex: (o) => (o?.full && opts.dataDir.endsWith('data-2') ? { indexed: 0, removed: 0, skipped: 0, duration_ms: 0 } : b.reindex(o)) })),
  'search-vietnamese': mutant((b) => ({ search: (q, o) => b.search(q.replace(/[^\x00-\x7f]+/g, ' '), o) })),
};

/** An error that means the mutant or the case crashed, not that a contract rule was found broken. */
const PROGRAMMING_ERROR = /is not a function|Cannot read prop|is not defined|is not iterable|undefined \(reading/;

test('the real tier-0 backend passes every conformance case', async () => {
  const { results } = await runConformance(tier0);
  assert.deepEqual(results.filter((r) => !r.ok), []);
  const core = results.filter((r) => r.suite === 'core').length;
  assert.ok(core >= 25 && core <= 30, `${core} core cases`);
});

for (const [caseId, make] of Object.entries(MUTANTS)) {
  test(`a backend that violates "${caseId}" is caught by that case, for the right reason`, async () => {
    const { results } = await runConformance(make, { only: [caseId] });
    const r = results.find((x) => x.id === caseId);
    assert.ok(r, `unknown case ${caseId}`);
    assert.equal(r.ok, false, `${caseId} passed although the backend breaks the rule it guards`);
    assert.doesNotMatch(r.error, PROGRAMMING_ERROR, `${caseId} failed because the test code crashed: ${r.error}`);
  });
}

test('every conformance case is guarded by at least one mutant or is a positive-only shape check', () => {
  const positiveOnly = new Set(['search-shape', 'search-finds-known-word', 'search-only-markdown-vault', 'search-no-match', 'search-accented-path', 'get-exact-content', 'get-missing', 'reindex-shape', 'reindex-picks-up-new-file', 'reindex-picks-up-edit', 'reindex-removes-deleted', 'capabilities-shape']);
  const unguarded = CASES.map((c) => c.id).filter((id) => !MUTANTS[id] && !positiveOnly.has(id));
  assert.deepEqual(unguarded, []);
});
