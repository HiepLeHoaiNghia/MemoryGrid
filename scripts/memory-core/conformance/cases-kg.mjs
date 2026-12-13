// plan: plans/261116-memory-core-followup/plan.md (Phase 2, approved: APPROVE: build 261116-memory-core-followup)
//
// Conformance cases for the `kg` capability (docs/memory-contract.md): temporal facts as `subject predicate object` with an
// optional `valid_from` and `valid_to` (both YYYY-MM-DD, both ends inclusive). The facts must live in markdown inside the vault
// so that losing the search index loses nothing. A fact with no `valid_to` is open and reports `current: true`.

import assert from 'node:assert/strict';
import { settled } from './cases.mjs';
import { fileMap } from './cases-capture.mjs';

const objects = (res) => res.facts.map((f) => f.object).sort();
const hanoiThenSaigon = async (b) => {
  await b.kg_add({ subject: 'Max', predicate: 'lives_in', object: 'Hanoi', valid_from: '2023-01-01', valid_to: '2024-06-30' });
  await b.kg_add({ subject: 'Max', predicate: 'lives_in', object: 'Saigon', valid_from: '2024-07-01' });
};

/** @type {{id: string, name: string, run: (env: object) => Promise<void>}[]} */
export const KG_CASES = [
  { id: 'kg-fact-valid-during-its-dates', name: 'a fact is returned for a date inside its validity', async run({ backend }) {
    await hanoiThenSaigon(backend);
    assert.deepEqual(objects(await backend.kg_query({ entity: 'Max', as_of: '2023-06-01' })), ['Hanoi']);
  } },
  { id: 'kg-fact-absent-before-it-starts', name: 'no fact is returned before any fact started', async run({ backend }) {
    await hanoiThenSaigon(backend);
    assert.deepEqual((await backend.kg_query({ entity: 'Max', as_of: '2022-06-01' })).facts, []);
  } },
  { id: 'kg-later-fact-replaces-earlier-in-time', name: 'after the first fact ended only the later one is returned', async run({ backend }) {
    await hanoiThenSaigon(backend);
    assert.deepEqual(objects(await backend.kg_query({ entity: 'Max', as_of: '2024-08-01' })), ['Saigon']);
  } },
  { id: 'kg-valid-to-is-inclusive', name: 'the last day of a fact still counts, the next day does not', async run({ backend }) {
    await backend.kg_add({ subject: 'Max', predicate: 'lives_in', object: 'Hanoi', valid_from: '2023-01-01', valid_to: '2024-06-30' });
    assert.deepEqual(objects(await backend.kg_query({ entity: 'Max', as_of: '2024-06-30' })), ['Hanoi']);
    assert.deepEqual((await backend.kg_query({ entity: 'Max', as_of: '2024-07-01' })).facts, []);
  } },
  { id: 'kg-current-flag-without-date', name: 'without a date every fact is listed and only open ones are current', async run({ backend }) {
    await hanoiThenSaigon(backend);
    const r = await backend.kg_query({ entity: 'Max' });
    assert.deepEqual(objects(r), ['Hanoi', 'Saigon']);
    assert.equal(r.facts.find((f) => f.object === 'Saigon').current, true);
    assert.equal(r.facts.find((f) => f.object === 'Hanoi').current, false);
  } },
  { id: 'kg-query-by-object-and-case', name: 'a fact is also found by its object, and names match regardless of case', async run({ backend }) {
    await backend.kg_add({ subject: 'Max', predicate: 'lives_in', object: 'Hanoi' });
    const byObject = await backend.kg_query({ entity: 'HANOI' });
    assert.equal(byObject.facts.length, 1);
    assert.equal(byObject.facts[0].subject, 'Max');
    assert.equal((await backend.kg_query({ entity: 'max' })).facts.length, 1);
  } },
  { id: 'kg-invalidate-ends-a-fact', name: 'invalidating an open fact ends it on that date and keeps its history', async run({ backend }) {
    await backend.kg_add({ subject: 'Ann', predicate: 'works_at', object: 'OldCo', valid_from: '2023-01-01' });
    const r = await backend.kg_invalidate({ subject: 'Ann', predicate: 'works_at', object: 'OldCo', ended: '2024-01-01' });
    assert.equal(r.updated, 1);
    assert.deepEqual((await backend.kg_query({ entity: 'Ann', as_of: '2025-01-01' })).facts, []);
    assert.deepEqual(objects(await backend.kg_query({ entity: 'Ann', as_of: '2023-06-01' })), ['OldCo']);
  } },
  { id: 'kg-rejects-bad-input', name: 'impossible dates, a reversed range and empty names are rejected', async run({ backend }) {
    const bad = [
      { subject: 'X', predicate: 'p', object: 'o', valid_from: '2024-13-45' },
      { subject: 'X', predicate: 'p', object: 'o', valid_from: 'yesterday' },
      { subject: 'X', predicate: 'p', object: 'o', valid_from: '2024-05-01', valid_to: '2024-01-01' },
      { subject: '', predicate: 'p', object: 'o' },
      { subject: 'X', predicate: '   ', object: 'o' },
    ];
    for (const f of bad) await assert.rejects(async () => backend.kg_add(f), JSON.stringify(f));
    assert.deepEqual((await backend.kg_query({ entity: 'X' })).facts, []);
  } },
  { id: 'kg-facts-are-markdown-and-searchable', name: 'facts are stored as notes under kg/ that ordinary search can find', async run({ backend, vault }) {
    const before = fileMap(vault);
    await backend.kg_add({ subject: 'Zenithproject', predicate: 'uses_database', object: 'Quartzdb' });
    const created = [...fileMap(vault).keys()].filter((k) => !before.has(k));
    assert.ok(created.length >= 1 && created.every((p) => p.startsWith('kg/') && p.endsWith('.md')), `created: ${created}`);
    assert.ok((await backend.search('Quartzdb', { limit: 5 })).some((r) => r.path.startsWith('kg/')));
  } },
  { id: 'kg-survives-index-loss', name: 'after the index is lost and rebuilt from markdown the same questions get the same answers', async run({ backend, reopenFresh }) {
    await hanoiThenSaigon(backend);
    const fresh = await reopenFresh();
    await fresh.reindex({ full: true });
    await settled(fresh);
    assert.deepEqual(objects(await fresh.kg_query({ entity: 'Max', as_of: '2023-06-01' })), ['Hanoi']);
    assert.deepEqual(objects(await fresh.kg_query({ entity: 'Max', as_of: '2024-08-01' })), ['Saigon']);
    assert.equal((await fresh.kg_query({ entity: 'Max' })).facts.find((f) => f.object === 'Saigon').current, true);
  } },
  { id: 'kg-query-does-not-write', name: 'asking questions changes no file', async run({ backend, vault }) {
    await hanoiThenSaigon(backend);
    const before = fileMap(vault);
    await backend.kg_query({ entity: 'Max' });
    await backend.kg_query({ entity: 'Max', as_of: '2023-06-01' });
    assert.deepEqual([...fileMap(vault)].sort(), [...before].sort());
  } },
  { id: 'kg-refuses-secrets', name: 'a fact that looks like a credential is refused and nothing is written', async run({ backend, vault }) {
    // Assembled here so this file holds no secret (it is part of the engine tree, which is scanned for them).
    const credential = ['gh', 'o_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
    const before = fileMap(vault);
    await assert.rejects(async () => backend.kg_add({ subject: 'Deploy bot', predicate: 'uses token', object: credential }), /secret|refused/i);
    await assert.rejects(async () => backend.kg_add({ subject: credential, predicate: 'is', object: 'a name' }), /secret|refused/i);
    const after = fileMap(vault);
    assert.deepEqual([...after.keys()].filter((p) => !before.has(p) && !p.startsWith('logs/')), [], 'no note was written (an audit log under logs/ is not a note)');
    assert.deepEqual((await backend.kg_query({ entity: 'Deploy bot' })).facts, [], 'the fact is not stored');
  } },
];

if (KG_CASES.length > 12) throw new Error(`the kg suite is capped at 12 cases, has ${KG_CASES.length}`);
