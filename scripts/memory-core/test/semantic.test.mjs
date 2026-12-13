// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 5, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// The semantic layer of the tier-0 backend, with a deterministic fake embedder so the tests need no model.
// The fake maps words that mean the same thing ("doctor", "physician") to one concept, so a vector search can
// find a note that shares no word with the query, which is exactly what keyword search cannot do.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackend } from '../tier0/index.mjs';
import { settled } from '../conformance/cases.mjs';
import { runConformance } from '../conformance/run.mjs';

const CONCEPTS = [['doctor', 'physician', 'clinician'], ['car', 'automobile', 'vehicle'], ['soup', 'broth', 'stew'], ['zebra'], ['quokka']];
const DIM = 512;

// Unknown words hash by their text (FNV-1a) into dimensions above the concept slots, so two different words
// almost never share a dimension; hashing by length would make "qqqxzjvvwk" and "deployment" collide.
const fnv = (w) => { let h = 2166136261; for (const ch of w) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; } return h; };

function fakeEmbedder({ model = 'fake-a', log = [], failQuery = false, failAll = false } = {}) {
  const vec = (text) => {
    const v = new Array(DIM).fill(0);
    for (const w of String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []) {
      const c = CONCEPTS.findIndex((g) => g.includes(w));
      v[c >= 0 ? c : 5 + (fnv(w) % (DIM - 5))] += 1;
    }
    return v;
  };
  return {
    model,
    multilingual: true,
    minScore: 0.2,
    async embed(texts) {
      if (failAll || (failQuery && texts.length === 1 && !texts[0].includes('\n'))) throw new Error('embedder down');
      log.push(...texts.map((t) => t.split('\n')[0]));
      return texts.map(vec);
    },
  };
}

test('a nonsense query returns nothing instead of the nearest unrelated notes', async () => {
  const v = vault(FILES);
  try {
    const b = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder() });
    b.reindex({ full: true });
    await settled(b);
    assert.deepEqual(await b.search('qqqxzjvvwk'), []);
    assert.equal((await b.search('doctor', { limit: 1 }))[0]?.path, 'a.md', 'a real query still finds its note');
    await b.close();
  } finally { v.clean(); }
});

test('a vector computed from the old text of an edited note no longer answers queries', async () => {
  const v = vault(FILES);
  try {
    const b = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder(), autoEmbed: false });
    b.reindex({ full: true });
    await b.embedPending({});
    assert.equal((await b.search('doctor', { limit: 1 }))[0]?.path, 'a.md');
    fs.writeFileSync(path.join(v.root, 'a.md'), '# Clinic\n\nOpening hours are nine to five.\n');
    b.reindex(); // the new vector is not computed yet
    assert.deepEqual(await b.search('doctor'), [], 'the old meaning of a.md must not match');
    await b.close();
  } finally { v.clean(); }
});

function vault(files) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-semantic-'));
  const root = path.join(tmp, 'vault');
  for (const [rel, body, mtime] of files) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
    if (mtime) fs.utimesSync(path.join(root, rel), new Date(mtime), new Date(mtime));
  }
  return { root, tmp, data: path.join(tmp, 'data'), clean: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

const FILES = [
  ['a.md', '# Clinic\n\nThe physician examined the patient.\n', '2026-01-01'],
  ['b.md', '# Garage\n\nThe automobile needs new tyres.\n', '2026-03-01'],
  ['c.md', '# Kitchen\n\nA warm broth with herbs.\n', '2026-02-01'],
];

test('a note that shares no word with the query is found by meaning', async () => {
  const v = vault(FILES);
  try {
    const kw = createBackend({ vaultRoot: v.root, dataDir: path.join(v.tmp, 'kw') });
    kw.reindex({ full: true });
    assert.deepEqual(await kw.search('doctor'), [], 'keyword search cannot find it');
    const sem = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder() });
    sem.reindex({ full: true });
    await settled(sem);
    assert.equal((await sem.search('doctor', { limit: 1 }))[0]?.path, 'a.md');
    await sem.close(); kw.close();
  } finally { v.clean(); }
});

test('capabilities declares semantic with the model, and counts pending vectors honestly', async () => {
  const v = vault(FILES);
  try {
    const b = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder(), autoEmbed: false });
    b.reindex({ full: true });
    let c = b.capabilities();
    assert.deepEqual(c.capabilities, ['capture', 'kg', 'semantic']);
    assert.deepEqual(c.embedding, { model: 'fake-a', multilingual: true });
    assert.equal(c.index_staleness.pending_vectors, 3);
    await b.embedPending({});
    c = b.capabilities();
    assert.equal(c.index_staleness.pending_vectors, 0);
    await b.close();
  } finally { v.clean(); }
});

test('the most recently edited files get their vectors first', async () => {
  const v = vault(FILES);
  try {
    const log = [];
    const b = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder({ log }), autoEmbed: false });
    b.reindex({ full: true });
    await b.embedPending({ max: 1 });
    assert.match(log[0], /garage/i, `first embedded: ${log[0]} (b.md is the newest)`);
    await b.close();
  } finally { v.clean(); }
});

test('vector work resumes after a restart without redoing finished files', async () => {
  const v = vault(FILES);
  try {
    const log1 = [];
    const first = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder({ log: log1 }), autoEmbed: false });
    first.reindex({ full: true });
    await first.embedPending({ max: 2 });
    await first.close(); // simulates the process stopping part-way
    assert.equal(log1.length, 2);
    const log2 = [];
    const second = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder({ log: log2 }), autoEmbed: false });
    second.reindex(); // nothing changed on disk
    assert.equal(second.capabilities().index_staleness.pending_vectors, 1);
    await second.embedPending({});
    assert.equal(log2.length, 1, 'only the one unfinished file is embedded');
    await second.close();
  } finally { v.clean(); }
});

test('changing the model re-embeds vectors but leaves the keyword index alone', async () => {
  const v = vault(FILES);
  try {
    const a = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder({ model: 'fake-a' }) });
    a.reindex({ full: true });
    await settled(a);
    await a.close();
    const log = [];
    const b = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder({ model: 'fake-b', log }), autoEmbed: false });
    const r = b.reindex();
    assert.equal(r.indexed, 0, 'keyword index is reused');
    assert.equal(r.skipped, 3);
    assert.equal(b.capabilities().index_staleness.pending_vectors, 3, 'every file needs a vector from the new model');
    await b.embedPending({});
    assert.equal(log.length, 3);
    await b.close();
  } finally { v.clean(); }
});

test('an edited file is re-embedded and an unchanged one is not', async () => {
  const v = vault(FILES);
  try {
    const log = [];
    const b = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder({ log }), autoEmbed: false });
    b.reindex({ full: true });
    await b.embedPending({});
    log.length = 0;
    fs.writeFileSync(path.join(v.root, 'c.md'), '# Kitchen\n\nA hearty stew with beans.\n');
    b.reindex();
    await b.embedPending({});
    assert.equal(log.length, 1);
    assert.match(log[0], /kitchen/i);
    await b.close();
  } finally { v.clean(); }
});

test('a deleted file leaves neither results nor pending work', async () => {
  const v = vault(FILES);
  try {
    const b = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder() });
    b.reindex({ full: true });
    await settled(b);
    fs.rmSync(path.join(v.root, 'a.md'));
    b.reindex();
    await settled(b);
    assert.ok(!(await b.search('doctor', { limit: 10 })).some((r) => r.path === 'a.md'));
    assert.equal(b.capabilities().index_staleness.pending_vectors, 0);
    await b.close();
  } finally { v.clean(); }
});

test('if the embedder is down at query time, search falls back to keywords instead of failing', async () => {
  const v = vault(FILES);
  try {
    const b = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder({ failQuery: true }) });
    b.reindex({ full: true });
    await settled(b);
    const r = await b.search('physician');
    assert.equal(r[0]?.path, 'a.md');
    await b.close();
  } finally { v.clean(); }
});

test('if the embedder is down while indexing, keyword search still works and the backlog is reported', async () => {
  const v = vault(FILES);
  try {
    const b = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder({ failAll: true }) });
    b.reindex({ full: true });
    await b.settle();
    assert.equal((await b.search('physician'))[0]?.path, 'a.md');
    assert.equal(b.capabilities().index_staleness.pending_vectors, 3);
    const r = await b.embedPending({});
    assert.match(r.error, /embedder down/);
    await b.close();
  } finally { v.clean(); }
});

test('path_prefix also limits semantic results', async () => {
  const v = vault([...FILES, ['docs/d.md', '# Another clinic\n\nA doctor visit.\n', '2026-04-01']]);
  try {
    const b = createBackend({ vaultRoot: v.root, dataDir: v.data, embedder: fakeEmbedder() });
    b.reindex({ full: true });
    await settled(b);
    const r = await b.search('physician', { limit: 10, filter: { path_prefix: 'docs/' } });
    assert.ok(r.length > 0 && r.every((x) => x.path.startsWith('docs/')));
    await b.close();
  } finally { v.clean(); }
});

test('the backend with a semantic layer passes the same conformance suite', async () => {
  const { results, unverified } = await runConformance((opts) => createBackend({ ...opts, embedder: fakeEmbedder() }));
  assert.deepEqual(results.filter((r) => !r.ok), []);
  assert.deepEqual(unverified, []);
});
