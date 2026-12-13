// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 14b, threshold T18). living-docs-exempt — see the plan.
// Test vaults A and B are fixtures (dream-a.json, dream-b.json): A was used to tune the mining, B was written before any tuning and run once after it.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dream, dreamLines } from '../dream.mjs';

const FIXTURES = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures');
const temp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-dream-'));
const put = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, `dream-${name}.json`), 'utf8'));
const vaultOf = (fx) => { const root = temp(); for (const n of fx.notes) put(root, n.path, n.text); return root; };

/** Every file under root (hidden ones too) with its hash: the vault as bytes. */
const snapshot = (root) => Object.fromEntries(fs.readdirSync(root, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(root, f)).isFile()).sort()
  .map((f) => [f, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex')]));

const covers = (cluster, theme) => theme.notes.filter((p) => cluster.notes.some((n) => n.path === p)).length / theme.notes.length >= 2 / 3;

for (const name of ['a', 'b']) {
  test(`T18 vault ${name.toUpperCase()}: at least 4 of the 5 recurring themes are in the first 10 topics, and at least 3 of the first 5 topics are real themes`, () => {
    const fx = fixture(name);
    const root = vaultOf(fx);
    try {
      const r = dream(root);
      const found = fx.themes.filter((t) => r.clusters.some((c) => covers(c, t)));
      const real5 = r.clusters.slice(0, 5).filter((c) => fx.themes.some((t) => covers(c, t))).length;
      console.log(`# vault ${name.toUpperCase()}: ${found.length}/5 themes in the first 10 topics (${fx.themes.map((t) => `${t.id}: ${r.clusters.findIndex((c) => covers(c, t)) + 1 || 'missed'}`).join(', ')}); real among the first 5: ${real5}/5; ${r.count} topics from ${r.mined} notes`);
      assert.ok(found.length >= 4, `found ${found.length} of 5`);
      assert.ok(real5 >= 3, `real among the first 5: ${real5}`);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
}

test('it writes nothing: every file of the vault, hidden ones too, has the same bytes after', () => {
  const fx = fixture('a');
  const root = vaultOf(fx);
  try {
    put(root, '.hidden/secret.md', 'staging database reset staging database reset\n');
    const before = snapshot(root);
    dreamLines(dream(root));
    assert.deepEqual(snapshot(root), before);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('1000 notes take less than 2 seconds, and the planted topics are still found among 1000 notes of other words', () => {
  const root = temp();
  try {
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const vocab = Array.from({ length: 600 }, (_, i) => `word${i.toString(36)}x`);
    const pick = (k) => Array.from({ length: k }, () => vocab[Math.floor(rnd() * vocab.length)]).join(' ');
    const topics = Array.from({ length: 10 }, (_, i) => `zebraphrase${i} quokkaphrase${i}`);
    for (let i = 0; i < 1000; i++) {
      const topic = i < 40 ? topics[i % 10] : '';
      put(root, `n/${i}.md`, `# Note ${i}\n\n${pick(12)}. ${topic} ${pick(10)}. ${pick(8)}.\n`);
    }
    const t0 = Date.now();
    const r = dream(root, { top: 20 });
    const ms = Date.now() - t0;
    console.log(`# 1000 notes: ${ms} ms, ${r.count} topics`);
    assert.ok(ms < 2000, `${ms} ms`);
    const found = topics.filter((t) => r.clusters.some((c) => c.terms.some((x) => x.startsWith(t.split(' ')[0])))).length;
    assert.ok(found >= 8, `found ${found} of 10 planted topics`);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('an empty vault, a vault with one note, and a vault of seven notes say there are too few and do not fail', () => {
  const root = temp();
  try {
    const empty = dream(root);
    assert.deepEqual([empty.enough, empty.count, empty.mined], [false, 0, 0]);
    assert.match(dreamLines(empty).join('\n'), /too few/);
    put(root, 'a.md', '# One\n\nstaging database reset every sunday\n');
    assert.equal(dream(root).enough, false);
    for (let i = 0; i < 6; i++) put(root, `n${i}.md`, `# N${i}\n\nstaging database reset sunday ${i}\n`);
    assert.equal(dream(root).enough, false, 'seven notes are fewer than eight');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a file that is not UTF-8, a file over 2 MB, a symbolic link, a hidden folder and the engine\'s own folders do not break it and are not mined', () => {
  const fx = fixture('a');
  const root = vaultOf(fx);
  try {
    fs.writeFileSync(path.join(root, 'binary.md'), Buffer.from([0xff, 0xfe, 0x00, 0x80, 0x81, 0xc3, 0x28]));
    fs.writeFileSync(path.join(root, 'huge.md'), `staging database reset ${'x'.repeat(2 * 1024 * 1024)}`);
    fs.symlinkSync(path.join(root, 'ideas'), path.join(root, 'linked'));
    for (const folder of ['.git', 'skills-learned', 'skill-evals']) for (let i = 0; i < 4; i++) put(root, `${folder}/n${i}.md`, '# Same\n\ncrimson heron parade crimson heron parade\n');
    const r = dream(root);
    assert.ok(r.unread.some((u) => u.path === 'huge.md'), 'the large file is reported, not mined');
    assert.ok(!r.clusters.some((c) => c.terms.some((t) => t.includes('heron'))), 'nothing from the hidden and the engine folders');
    assert.ok(r.clusters.every((c) => c.notes.every((n) => !n.path.startsWith('linked/'))), 'a link is not followed');
    assert.ok(r.clusters.length >= 4, 'the real topics are still there');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('notes that all carry the same title are a template, not a topic; the same words in notes with different titles are a topic', () => {
  const root = temp();
  try {
    for (let i = 0; i < 5; i++) put(root, `daily/${i}.md`, '# Daily log\n\nfollow up with finance about quarterly forecast review\n');
    for (let i = 0; i < 40; i++) put(root, `misc/${i}.md`, `# Unrelated heading ${i}\n\nsomething entirely different number ${i} about gardening tomatoes\n`);
    assert.ok(!dream(root).clusters.some((c) => c.terms.some((t) => t.includes('forecast'))), 'a template');
    for (let i = 0; i < 5; i++) put(root, `daily/${i}.md`, `# Log of day ${i}\n\nfollow up with finance about quarterly forecast review\n`);
    assert.ok(dream(root).clusters.some((c) => c.terms.some((t) => t.includes('forecast'))), 'a topic');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('min and top: a topic of 3 notes is gone at min 4, and top limits the list', () => {
  const fx = fixture('a');
  const root = vaultOf(fx);
  try {
    const r3 = dream(root);
    assert.ok(r3.clusters.some((c) => c.notes.length === 3));
    const r4 = dream(root, { min: 4 });
    assert.ok(r4.clusters.every((c) => c.notes.length >= 4));
    assert.equal(dream(root, { top: 2 }).clusters.length, 2);
    assert.match(dreamLines(r3).join('\n'), /nothing was written/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('each topic names its notes with their dates and one line from a note that holds its words', () => {
  const fx = fixture('a');
  const root = vaultOf(fx);
  try {
    const top = dream(root).clusters[0];
    assert.match(top.theme, /staging/);
    assert.ok(top.notes.every((n) => /^\d{4}-\d{2}-\d{2}$/.test(n.modified) && n.path.endsWith('.md')));
    assert.match(top.example, /staging database/i);
    assert.ok(top.example.length <= 160);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

/** A vault of 12 notes with different titles and nothing in common, so that a few planted notes are the only candidates for a topic. */
const filler = (root) => { for (let i = 0; i < 12; i++) put(root, `filler/${i}.md`, `# Filler heading ${i}\n\nuniqueword${i}a uniqueword${i}b uniqueword${i}c elsewhere${i}\n`); };
const themes = (r) => r.clusters.flatMap((c) => c.terms);

test('words that say nothing (the, that, about, ...) do not make a topic by being in many notes', () => {
  const root = temp();
  try {
    filler(root);
    for (let i = 0; i < 3; i++) put(root, `plain/${i}.md`, `# Plain ${i}\n\nthis about there other thing which should could would over ${i}\n`);
    assert.ok(!themes(dream(root)).some((t) => /\b(about|there|which|should|could|would|other|thing)\b/.test(t)), themes(dream(root)).join(', '));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the engine\'s own folders (learned skills, skill reports) are not mined even when their notes have different titles', () => {
  const root = temp();
  try {
    filler(root);
    for (const folder of ['skills-learned', 'skill-evals']) for (let i = 0; i < 4; i++) put(root, `${folder}/n${i}.md`, `# Title ${folder} ${i}\n\ncrimson heron parade ${i}\n`);
    assert.ok(!themes(dream(root)).some((t) => t.includes('heron')));
    for (let i = 0; i < 3; i++) put(root, `normal/n${i}.md`, `# Normal title ${i}\n\ncrimson heron parade ${i}\n`);
    assert.ok(themes(dream(root)).some((t) => t.includes('heron')), 'the same notes in a normal folder are a topic');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a topic held by several words of the same notes outranks one held by a single bigram of as many notes', () => {
  const root = temp();
  try {
    filler(root);
    for (let i = 0; i < 3; i++) put(root, `rich/${i}.md`, `# Rich ${i}\n\nmangrove seedling nursery planting. watering schedule tide. mangrove seedling.\n`);
    for (let i = 0; i < 3; i++) put(root, `poor/${i}.md`, `# Poor ${i}\n\nlantern festival ${i}. unrelated${i}x filler${i}y.\n`);
    const r = dream(root);
    const rank = (word) => r.clusters.findIndex((c) => c.terms.some((t) => t.includes(word)));
    assert.ok(rank('mangrove') >= 0 && rank('lantern') >= 0);
    assert.ok(rank('mangrove') < rank('lantern'), 'the topic with more shared words comes first');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('two words are a pair only when they are next to each other in at least `min` notes; a pair in two notes is not a topic by itself', () => {
  const root = temp();
  try {
    filler(root);
    put(root, 'k/0.md', '# K0\n\nkiwi pelican seen\n');
    put(root, 'k/1.md', '# K1\n\nkiwi pelican seen again\n');
    put(root, 'k/2.md', '# K2\n\npelican far from the kiwi\n');
    const r = dream(root);
    assert.ok(!themes(r).includes('kiwi pelican'), themes(r).join(', '));
    assert.ok(themes(r).includes('kiwi') || themes(r).includes('pelican'), 'the two single words are still a weak topic');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('two words on either side of a full stop are not a pair', () => {
  const root = temp();
  try {
    filler(root);
    for (let i = 0; i < 3; i++) put(root, `s/${i}.md`, `# S${i}\n\nI saw an orchid. harvest comes later ${i}\n`);
    assert.ok(!themes(dream(root)).includes('orchid harvest'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the front matter of notes is not text: the same tags in notes about different things are not a topic', () => {
  const root = temp();
  try {
    filler(root);
    for (let i = 0; i < 3; i++) put(root, `f/${i}.md`, `---\ntags: [zebracorn, quokkawing]\n---\n# Different ${i}\n\nsomething${i}a else${i}b\n`);
    assert.ok(!themes(dream(root)).some((t) => t.includes('zebracorn') || t.includes('quokkawing')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
