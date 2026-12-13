// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3). living-docs-exempt — test of benchmark data and tooling.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVault, documentedCase, datedFacts } from '../benchmark/care-test.mjs';

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '../benchmark/data');
const manifest = JSON.parse(fs.readFileSync(path.join(DATA, 'synthetic-planted.json'), 'utf8'));
const notes = (f) => fs.readFileSync(path.join(DATA, 'synthetic-notes', f), 'utf8');

test('the planted vault has what the plan says: 275 notes, 20 duplicate pairs, 10 contradictions (5 by number, 5 by name), 15 replaced notes, 15 old notes that are still true', () => {
  assert.equal(fs.readdirSync(path.join(DATA, 'synthetic-notes')).length, 275);
  assert.equal(manifest.duplicates.length, 20);
  assert.equal(manifest.contradictions.length, 10);
  assert.equal(manifest.contradictions.filter((c) => c.kind === 'num').length, 5);
  assert.equal(manifest.contradictions.filter((c) => c.kind === 'text').length, 5);
  assert.equal(manifest.stale.length, 15);
  assert.equal(manifest.oldButTrue.length, 15);
  assert.ok(manifest.counts.vietnamese >= 60, 'a real share of the notes is Vietnamese');
});

test('every note states its own fact: it contains the service name and the value the manifest says, and two notes of a contradiction hold different values', () => {
  for (const [file, f] of Object.entries(manifest.facts)) {
    const text = notes(file);
    assert.ok(text.includes(f.value), `${file} holds ${f.value}`);
    assert.ok(text.toLowerCase().includes(f.entity.toLowerCase()), `${file} names ${f.entity}`);
  }
  for (const c of manifest.contradictions) {
    const [a, b] = c.notes.map((n) => manifest.facts[n]);
    assert.equal(a.entity, b.entity);
    assert.equal(a.attr, b.attr);
    assert.notEqual(a.value, b.value);
  }
});

test('the synthetic questions point at the note that holds the answer, quote it exactly and never contain the answer', () => {
  const qs = fs.readFileSync(path.join(DATA, 'synthetic-questions.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(qs.length, 80);
  assert.equal(qs.filter((q) => q.lang === 'vi').length, 40);
  for (const q of qs) {
    const f = manifest.facts[q.path];
    assert.ok(f, `${q.id}: ${q.path} is a note of the corpus`);
    assert.ok(notes(q.path).replace(/\s+/g, ' ').includes(q.quote.replace(/\s+/g, ' ')), `${q.id}: quote is in the note`);
    assert.ok(q.quote.includes(f.value), `${q.id}: the quote holds the answer`);
    assert.ok(!q.q.includes(f.value) && !q.q_para.includes(f.value), `${q.id}: the question does not give the answer away`);
  }
});

test('buildVault gives the 30 old notes a date over a year ago and every other note a date within 120 days, so a run can be repeated', () => {
  const now = Date.now();
  const root = buildVault(manifest, now);
  try {
    const old = new Set([...manifest.stale.map((s) => s.old), ...manifest.oldButTrue]);
    for (const f of fs.readdirSync(root)) {
      const days = (now - fs.statSync(path.join(root, f)).mtimeMs) / 86_400_000;
      if (old.has(f)) assert.ok(days >= 399 && days <= 701, `${f}: ${days}`); else assert.ok(days >= 0.9 && days <= 121, `${f}: ${days}`);
    }
    assert.equal(old.size, 30);
    // the case `mg memory conflicts` names (a near copy with another number) is found: the tool works as described, so the misses of the planted test come from its design, not from a broken run
    assert.deepEqual(documentedCase(manifest, root), { trials: 5, found: 5 });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('dated facts: a fact that changes answers with the value of the day asked, in all ten scenarios', async () => {
  const r = await datedFacts();
  assert.equal(r.length, 10);
  assert.deepEqual(r.filter((x) => !x.passed).map((x) => x.notes), []);
});
