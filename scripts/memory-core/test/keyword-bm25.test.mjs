// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3b). living-docs-exempt — test of scripts/memory-core/tier0/index.mjs.
//
// Keyword search used SQLite FTS5 bm25(), whose idf counts a word that is in more than half of the notes for about nothing and whose k1 is fixed at 1.2; on the Kubernetes
// documentation and on a real vault it ranked below plain BM25 (reports/keyword-search-cause.md). The ranking is now BM25 with idf log(1+(N-n+0.5)/(n+0.5)), k1 1.5 and b 0.75.
// This test pins that formula with a reference written here, on notes whose words follow a skewed distribution so that some words are in more than half of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBackend } from '../tier0/index.mjs';
import { mulberry32 } from '../../memory-eval/lib/metrics.mjs';

const K1 = 1.5, B = 0.75, TITLE_WEIGHT = 3;
const words = (s) => (String(s).normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
const titleOf = (rel, body) => { const h = /^#\s+(.+)$/m.exec(body); return `${path.posix.basename(rel, '.md').replace(/[-_]/g, ' ')} ${h ? h[1] : ''}`.trim(); };

function makeVault(seed = 11, n = 80) {
  const rand = mulberry32(seed);
  const vocab = Array.from({ length: 40 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}x`);
  const weight = vocab.map((_, i) => 1 / (i + 1));
  const total = weight.reduce((a, b) => a + b, 0);
  const draw = () => { let r = rand() * total; for (let i = 0; i < vocab.length; i++) { r -= weight[i]; if (r <= 0) return vocab[i]; } return vocab[0]; };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kw-bm25-'));
  const notes = [];
  for (let i = 0; i < n; i++) {
    const rel = `note-${String(i).padStart(2, '0')}.md`;
    const heading = `${draw()} ${draw()}`;
    const body = `# ${heading}\n\n${Array.from({ length: 30 + Math.floor(rand() * 90) }, draw).join(' ')}\n`;
    fs.writeFileSync(path.join(root, rel), body);
    notes.push({ rel, body });
  }
  return { root, notes, vocab, rand, draw };
}

/** The reference: BM25 over title and body, title words counted TITLE_WEIGHT times, length = all words of title and body. */
function reference(notes, query) {
  const docs = notes.map((d) => {
    const t = words(titleOf(d.rel, d.body)), b = words(d.body), tf = new Map();
    for (const w of b) tf.set(w, (tf.get(w) ?? 0) + 1);
    for (const w of t) tf.set(w, (tf.get(w) ?? 0) + TITLE_WEIGHT);
    return { rel: d.rel, tf, len: t.length + b.length };
  });
  const N = docs.length, avg = docs.reduce((a, d) => a + d.len, 0) / N;
  const terms = [...new Set(words(query).filter((w) => [...w].length >= 3))];
  const df = new Map(terms.map((w) => [w, docs.filter((d) => d.tf.has(w)).length]));
  return docs.map((d) => {
    let s = 0;
    for (const w of terms) { const tf = d.tf.get(w); if (!tf) continue; const n = df.get(w); s += Math.log(1 + (N - n + 0.5) / (n + 0.5)) * tf * (K1 + 1) / (tf + K1 * (1 - B + B * d.len / avg)); }
    return { rel: d.rel, s };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || (a.rel < b.rel ? -1 : 1));
}

test('the top 10 of keyword search is BM25 with idf log(1+...), k1 1.5, b 0.75, on a vault where some words are in more than half of the notes', async () => {
  const { root, notes, vocab, rand } = makeVault();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kw-bm25-idx-'));
  const backend = createBackend({ vaultRoot: root, dataDir });
  try {
    await backend.reindex({ full: true });
    const dfOf = (w) => notes.filter((d) => words(d.body).includes(w) || words(titleOf(d.rel, d.body)).includes(w)).length;
    assert.ok(vocab.some((w) => dfOf(w) > notes.length / 2), 'the test vault has words in more than half of the notes: that is where FTS5 bm25 differs');
    let checked = 0;
    for (let q = 0; q < 25; q++) {
      const query = Array.from({ length: 3 + Math.floor(rand() * 4) }, () => vocab[Math.floor(rand() * vocab.length)]).join(' ');
      const want = reference(notes, query).slice(0, 10);
      const got = await backend.search(query, { limit: 10 });
      assert.equal(got.length, want.length, `${query}: number of results`);
      want.forEach((w, i) => {
        assert.ok(Math.abs(got[i].score - w.s) < 1e-9, `${query} rank ${i + 1}: score ${got[i].score} wanted ${w.s}`);
        if (i + 1 < want.length && Math.abs(want[i + 1].s - w.s) > 1e-9 && i > 0 && Math.abs(want[i - 1].s - w.s) > 1e-9) assert.equal(got[i].path, w.rel, `${query} rank ${i + 1}: path`);
      });
      checked++;
    }
    assert.equal(checked, 25);
  } finally {
    await backend.close?.();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('an index written by the version before (no document length stored) is rebuilt on the next reindex and then answers with the same ranking', async () => {
  const { root, notes, vocab, rand } = makeVault(5, 40);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kw-bm25-old-'));
  try {
    // an old index: the three tables as they were, filled for every note, no `ntok` column
    const db = new DatabaseSync(path.join(dataDir, 'index.sqlite'));
    db.exec(`create table files (path text primary key, mtime_ms integer not null, size integer not null, chash text not null default '');
             create virtual table docs using fts5(path unindexed, title, body, tokenize = 'unicode61 remove_diacritics 0');
             create table vecs (path text not null, model text not null, chash text not null, dim integer not null, vec blob not null, primary key (path, model));`);
    for (const d of notes) {
      const st = fs.statSync(path.join(root, d.rel));
      db.prepare('insert into docs (path, title, body) values (?, ?, ?)').run(d.rel, titleOf(d.rel, d.body), d.body);
      db.prepare('insert into files (path, mtime_ms, size, chash) values (?, ?, ?, ?)').run(d.rel, Math.trunc(st.mtimeMs), st.size, 'x');
    }
    db.close();
    const backend = createBackend({ vaultRoot: root, dataDir });
    try {
      const query = Array.from({ length: 4 }, () => vocab[Math.floor(rand() * vocab.length)]).join(' ');
      await assert.doesNotReject(backend.search(query, { limit: 10 }), 'searching an old index must not throw before it is rebuilt');
      const r = await backend.reindex();
      assert.equal(r.indexed, notes.length, 'every note of an old index is indexed again: its length was never stored');
      const want = reference(notes, query).slice(0, 10);
      const got = await backend.search(query, { limit: 10 });
      assert.deepEqual(got.map((x) => Math.round(x.score * 1e9)), want.map((x) => Math.round(x.s * 1e9)));
    } finally {
      await backend.close?.();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
