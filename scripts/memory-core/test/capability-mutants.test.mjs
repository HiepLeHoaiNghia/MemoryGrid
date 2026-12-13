// plan: plans/261116-memory-core-followup/plan.md (Phase 2, approved: APPROVE: build 261116-memory-core-followup)
//
// The capture and kg suites are worth having only if a backend that breaks a rule fails the case guarding it, for the
// right reason. Each mutant wraps the real tier-0 backend with one deliberate violation. A case that fails because the
// mutant or the test code crashed (a TypeError) proves nothing, so that is rejected too.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createBackend as tier0 } from '../tier0/index.mjs';
import { runConformance, CAPABILITY_SUITES } from '../conformance/run.mjs';

const mutant = (patch) => (opts) => {
  const base = tier0(opts);
  return { ...base, ...patch(base, opts) };
};
const writeFile = (root, rel, body) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), body); };

const CAPTURE = {
  'capture-note-has-the-text-verbatim': mutant((b) => ({ capture: (t, o) => b.capture(t.toUpperCase(), o) })),
  'capture-source-is-recorded': mutant((b) => ({ capture: (t) => b.capture(t) })),
  'capture-searchable-immediately': mutant((b, { vaultRoot }) => ({ capture: (t) => { const id = crypto.randomBytes(6).toString('hex'); const rel = `captures/${id}.md`; writeFile(vaultRoot, rel, `${t}\n`); return { id, path: rel }; } })),
  'capture-survives-index-loss': mutant((b) => {
    const memory = new Map();
    return {
      capture: (t) => { const id = crypto.randomBytes(6).toString('hex'); memory.set(`captures/${id}.md`, t); return { id, path: `captures/${id}.md` }; },
      get: (p) => (memory.has(p) ? { path: p, content: memory.get(p), mtime: new Date().toISOString() } : b.get(p)),
      search: async (q, o) => [...[...memory].filter(([, t]) => t.includes(q)).map(([p, t]) => ({ path: p, score: 1, snippet: t.slice(0, 100) })), ...(await b.search(q, o))],
    };
  }),
  'capture-twice-keeps-both': mutant((b) => { const seen = new Map(); return { capture: (t, o) => { if (!seen.has(t)) seen.set(t, b.capture(t, o)); return seen.get(t); } }; }),
  'capture-rejects-empty': mutant((b, { vaultRoot }) => ({ capture: (t, o) => (t.trim() === '' ? (writeFile(vaultRoot, 'captures/empty.md', '\n'), { id: 'empty', path: 'captures/empty.md' }) : b.capture(t, o)) })),
  'capture-only-writes-under-captures': mutant((b, { vaultRoot }) => ({ capture: (t, o) => { const rel = `captures/${o?.source ?? 'x'}.md`; writeFile(vaultRoot, rel, `${t}\n`); return { id: 'x', path: rel }; } })),
  'capture-does-not-modify-existing-notes': mutant((b, { vaultRoot }) => ({ capture: (t, o) => { fs.appendFileSync(path.join(vaultRoot, 'notes/alpha.md'), `\ncaptured: ${t}\n`); return b.capture(t, o); } })),
  'capture-large-text': mutant((b) => ({ capture: (t, o) => b.capture(t.slice(0, 10_000), o) })),
  // refuses, but only after writing the note: the refusal alone is not enough, nothing may be written
  'capture-refuses-secrets': mutant((b, { vaultRoot }) => ({ capture: (t) => { writeFile(vaultRoot, `captures/leaked-${crypto.randomBytes(3).toString('hex')}.md`, t); throw new Error('secret detected, refused'); } })),
};

const KG = {
  'kg-fact-valid-during-its-dates': mutant((b) => ({ kg_query: (q) => b.kg_query({ entity: q.entity }) })),
  'kg-fact-absent-before-it-starts': mutant((b) => ({ kg_query: (q) => { const r = b.kg_query({ entity: q.entity }); return q.as_of ? { ...r, facts: r.facts.filter((f) => f.valid_to === null || q.as_of <= f.valid_to) } : r; } })),
  'kg-valid-to-is-inclusive': mutant((b) => ({ kg_query: (q) => { const r = b.kg_query(q); return { ...r, facts: r.facts.filter((f) => f.valid_to !== q.as_of) }; } })),
  'kg-current-flag-without-date': mutant((b) => ({ kg_query: (q) => { const r = b.kg_query(q); return { ...r, facts: r.facts.map((f) => ({ ...f, current: true })) }; } })),
  'kg-query-by-object-and-case': mutant((b) => ({ kg_query: (q) => { const r = b.kg_query(q); return { ...r, facts: r.facts.filter((f) => f.direction === 'outgoing') }; } })),
  'kg-invalidate-ends-a-fact': mutant(() => ({ kg_invalidate: () => ({ updated: 0 }) })),
  'kg-rejects-bad-input': mutant((b) => ({ kg_add: (f) => b.kg_add({ ...f, subject: f.subject || 'X', predicate: f.predicate?.trim() || 'p', valid_from: /^\d{4}-\d{2}-\d{2}$/.test(f.valid_from ?? '') && !/-13-/.test(f.valid_from) ? f.valid_from : undefined, valid_to: undefined }) })),
  'kg-facts-are-markdown-and-searchable': mutant((b, { vaultRoot }) => ({ kg_add: (f) => { const file = path.join(vaultRoot, 'kg-store.json'); const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []; all.push(f); fs.writeFileSync(file, JSON.stringify(all)); return { id: 'j', path: 'kg-store.json' }; }, kg_query: () => ({ facts: [], count: 0 }) })),
  'kg-survives-index-loss': mutant(() => {
    const facts = [];
    const within = (f, d) => !d || ((f.valid_from == null || f.valid_from <= d) && (f.valid_to == null || d <= f.valid_to));
    return {
      kg_add: (f) => { if (!/^[^\n]+$/.test(f.subject ?? '') || !f.predicate?.trim() || !f.object?.trim()) throw new Error('bad'); for (const k of ['valid_from', 'valid_to']) if (f[k] && !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(f[k])) throw new Error('bad date'); if (f.valid_from && f.valid_to && f.valid_from > f.valid_to) throw new Error('bad range'); facts.push({ ...f, valid_from: f.valid_from ?? null, valid_to: f.valid_to ?? null }); return { id: 'm', path: 'kg/memory.md' }; },
      kg_query: (q) => { const e = q.entity.toLowerCase(); const hit = facts.filter((f) => (f.subject.toLowerCase() === e || f.object.toLowerCase() === e) && within(f, q.as_of)).map((f) => ({ ...f, current: f.valid_to === null, direction: f.subject.toLowerCase() === e ? 'outgoing' : 'incoming' })); return { facts: hit, count: hit.length }; },
      kg_invalidate: ({ subject, predicate, object, ended }) => { let n = 0; for (const f of facts) if (f.subject === subject && f.predicate === predicate && f.object === object && f.valid_to === null) { f.valid_to = ended; n++; } return { updated: n }; },
    };
  }),
  'kg-query-does-not-write': mutant((b, { vaultRoot }) => ({ kg_query: (q) => { const dir = path.join(vaultRoot, 'kg'); if (fs.existsSync(dir)) for (const n of fs.readdirSync(dir)) fs.appendFileSync(path.join(dir, n), '\n'); return b.kg_query(q); } })),
  'kg-refuses-secrets': mutant(() => ({ kg_add: () => ({ id: 'accepted', path: 'kg/accepted.md' }) })),
};

const PROGRAMMING_ERROR = /is not a function|Cannot read prop|is not defined|is not iterable|undefined \(reading/;

test('the real tier-0 backend passes the core suite and both capability suites', async () => {
  const { results, unverified } = await runConformance(tier0);
  assert.deepEqual(results.filter((r) => !r.ok), []);
  assert.deepEqual(unverified, []);
  const suites = new Set(results.map((r) => r.suite));
  assert.deepEqual([...suites].sort(), ['capture', 'core', 'kg']);
});

for (const [suite, table] of [['capture', CAPTURE], ['kg', KG]]) {
  for (const [caseId, make] of Object.entries(table)) {
    test(`${suite}: a backend that violates "${caseId}" is caught by that case, for the right reason`, async () => {
      const { results } = await runConformance(make, { only: [caseId] });
      const r = results.find((x) => x.id === caseId);
      assert.ok(r, `unknown case ${caseId}`);
      assert.equal(r.ok, false, `${caseId} passed although the backend breaks the rule it guards`);
      assert.doesNotMatch(r.error, PROGRAMMING_ERROR, `${caseId} failed because the test code crashed: ${r.error}`);
    });
  }
}

test('every case in a capability suite is guarded by a mutant or is a positive-only shape check', () => {
  const positiveOnly = new Set(['capture-returns-id-and-path', 'capture-source-is-recorded', 'capture-large-text', 'kg-later-fact-replaces-earlier-in-time']);
  const unguarded = [...CAPABILITY_SUITES.capture, ...CAPABILITY_SUITES.kg].map((c) => c.id).filter((id) => !CAPTURE[id] && !KG[id] && !positiveOnly.has(id));
  assert.deepEqual(unguarded, []);
});

test('a capability suite runs only for a backend that declares the capability', async () => {
  const keywordOnly = (opts) => { const b = tier0(opts); return { ...b, capabilities: () => ({ ...b.capabilities(), capabilities: [] }) }; };
  const { results } = await runConformance(keywordOnly, { only: ['capture-returns-id-and-path', 'kg-query-does-not-write', 'search-shape'] });
  assert.deepEqual(results.map((r) => r.id), ['search-shape']);
});

test('a backend that declares capture but implements nothing fails the suite instead of skipping it', async () => {
  const liar = (opts) => { const b = tier0(opts); return { ...b, capture: undefined }; };
  const { results } = await runConformance(liar, { only: ['capture-returns-id-and-path'] });
  assert.equal(results[0].ok, false);
});
