// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 2, rot control: kg_add ends the old value, capture keys, the hidden archive, prune). living-docs-exempt — tests of scripts/memory-core, see docs/features/memory/memory-core/feature.md.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createCaptureKg } from '../tier0/capture-kg.mjs';
import { createBackend } from '../tier0/index.mjs';
import { callTool, OPTIONAL_TOOLS } from '../mcp-server.mjs';
import { ARCHIVE_DIR, archiveNote, listArchived, restoreArchived, prune, pruneCandidates } from '../archive.mjs';
import { walk } from '../hygiene.mjs';
import { review } from '../review.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MG = path.join(HERE, '..', '..', 'mg-cli', 'mg.mjs');
const DAY = 86_400_000;
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rot-')));
const put = (root, rel, text) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
const age = (abs, days) => { const t = new Date(Date.now() - days * DAY); fs.utimesSync(abs, t, t); };
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
/** A hash of every file of the folder, except the archive's own journal (a move is recorded there on purpose). */
const hashDir = (dir, skip = []) => {
  const h = crypto.createHash('sha256');
  (function walkDir(d) {
    for (const n of fs.readdirSync(d).sort()) {
      const p = path.join(d, n);
      const rel = path.relative(dir, p);
      if (skip.includes(rel)) continue;
      if (fs.statSync(p).isDirectory()) walkDir(p);
      else h.update(`${rel}\0`).update(fs.readFileSync(p));
    }
  }(dir));
  return h.digest('hex');
};
const kgOf = (root) => createCaptureKg({ root, reindexPaths: () => [] });
const isoDay = (d) => d.toISOString().slice(0, 10);

// ---- memory_kg_add ends the value that was current -----------------------------------------------------------------------

test('kg_add ends the current value of the same subject and predicate the day before the new one starts, and keeps it as history', () => {
  const root = tmp();
  const kg = kgOf(root);
  kg.kgAdd({ subject: 'billing', predicate: 'database', object: 'MySQL', valid_from: '2025-01-01' });
  const r = kg.kgAdd({ subject: 'billing', predicate: 'database', object: 'Postgres', valid_from: '2026-06-01' });
  assert.deepEqual(r.ended.map((e) => [e.object, e.valid_to]), [['MySQL', '2026-05-31']]);
  const objects = (as_of) => kg.kgQuery({ entity: 'billing', as_of }).facts.map((f) => f.object);
  assert.deepEqual(objects('2026-12-12'), ['Postgres']);
  assert.deepEqual(objects('2026-06-01'), ['Postgres'], 'on the day the new value starts the old one is no longer valid');
  assert.deepEqual(objects('2026-05-31'), ['MySQL']);
  assert.deepEqual(objects('2026-01-01'), ['MySQL']);
  assert.equal(kg.kgQuery({ entity: 'billing' }).facts.filter((f) => f.current).length, 1, 'one current value');
});

test('kg_add of the value that is already current changes nothing and says so', () => {
  const root = tmp();
  const kg = kgOf(root);
  const first = kg.kgAdd({ subject: 'billing', predicate: 'database', object: 'Postgres', valid_from: '2026-06-01' });
  const file = path.join(root, first.path);
  const before = sha(file);
  const again = kg.kgAdd({ subject: 'billing', predicate: 'database', object: 'postgres', valid_from: '2026-09-09' });
  assert.equal(again.unchanged, true);
  assert.equal(sha(file), before, 'the file is byte for byte the same');
  assert.equal(kg.kgQuery({ entity: 'billing' }).count, 1);
});

test('kg_add with multi: true keeps both values current, for a predicate that holds several values', () => {
  const root = tmp();
  const kg = kgOf(root);
  kg.kgAdd({ subject: 'nam', predicate: 'knows', object: 'Alice', valid_from: '2025-01-01' });
  const r = kg.kgAdd({ subject: 'nam', predicate: 'knows', object: 'Bob', valid_from: '2025-02-01', multi: true });
  assert.equal(r.ended, undefined);
  assert.deepEqual(kg.kgQuery({ entity: 'nam' }).facts.filter((f) => f.current).map((f) => f.object).sort(), ['Alice', 'Bob']);
});

test('kg_add without a start date starts today and ends the old value yesterday', () => {
  const root = tmp();
  const kg = kgOf(root);
  kg.kgAdd({ subject: 'search', predicate: 'owner', object: 'Alpha', valid_from: '2020-01-01' });
  const r = kg.kgAdd({ subject: 'search', predicate: 'owner', object: 'Bravo' });
  const today = isoDay(new Date());
  assert.equal(r.ended[0].valid_to, isoDay(new Date(Date.parse(`${today}T00:00:00Z`) - DAY)));
  const bravo = kg.kgQuery({ entity: 'search' }).facts.find((f) => f.object === 'Bravo');
  assert.equal(bravo.valid_from, today);
});

test('kg_add of a closed past fact does not end anything, and a past fact added late is closed the day before the value that follows it', () => {
  const root = tmp();
  const kg = kgOf(root);
  kg.kgAdd({ subject: 'billing', predicate: 'database', object: 'Postgres', valid_from: '2026-06-01' });
  const closed = kg.kgAdd({ subject: 'billing', predicate: 'database', object: 'Access', valid_from: '2010-01-01', valid_to: '2012-12-31' });
  assert.equal(closed.ended, undefined);
  kg.kgAdd({ subject: 'billing', predicate: 'database', object: 'Oracle', valid_from: '2024-01-01' });
  const facts = kg.kgQuery({ entity: 'billing' }).facts;
  const oracle = facts.find((f) => f.object === 'Oracle');
  assert.equal(oracle.valid_to, '2026-05-31');
  assert.deepEqual(facts.filter((f) => f.current).map((f) => f.object), ['Postgres'], 'two values are never current at once');
});

test('kg_add for a subject and predicate with no current value answers as before (no ended, no unchanged)', () => {
  const root = tmp();
  const r = kgOf(root).kgAdd({ subject: 'x', predicate: 'p', object: 'o', valid_from: '2025-01-01' });
  assert.deepEqual(Object.keys(r).sort(), ['id', 'path']);
});

// ---- the hidden archive ---------------------------------------------------------------------------------------------------

test('archiving moves a note under .mg-archive/ with its bytes untouched, records it in a journal, and restoring puts the same bytes back', () => {
  const root = tmp();
  const abs = put(root, 'captures/2026-01-01-aaa.md', '---\nid: aaa\n---\n\nOne note.\n');
  const before = sha(abs);
  const a = archiveNote(root, 'captures/2026-01-01-aaa.md', { reason: 'test', replacedBy: 'captures/new.md' });
  assert.equal(a.to, `${ARCHIVE_DIR}/captures/2026-01-01-aaa.md`);
  assert.ok(!fs.existsSync(abs));
  assert.equal(sha(path.join(root, a.to)), before, 'the archived bytes are the original bytes');
  const list = listArchived(root);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].from, list[0].to, list[0].reason, list[0].replacedBy], ['captures/2026-01-01-aaa.md', a.to, 'test', 'captures/new.md']);
  const preview = restoreArchived(root, { path: a.to });
  assert.equal(preview.applied, false);
  assert.ok(!fs.existsSync(abs), 'a preview moves nothing');
  const done = restoreArchived(root, { path: a.to, apply: true });
  assert.equal(done.restored.length, 1);
  assert.equal(sha(abs), before, 'restored byte for byte');
  assert.equal(listArchived(root).length, 0);
});

test('restoring over a file that exists is refused and nothing moves', () => {
  const root = tmp();
  put(root, 'captures/x.md', 'old\n');
  const a = archiveNote(root, 'captures/x.md', { reason: 'test' });
  put(root, 'captures/x.md', 'someone wrote a new one here\n');
  const r = restoreArchived(root, { path: a.to, apply: true });
  assert.equal(r.restored.length, 0);
  assert.match(r.refused[0].reason, /already exists/);
  assert.ok(fs.existsSync(path.join(root, a.to)), 'the archived note is still there');
});

test('a second archived note with the same name does not overwrite the first', () => {
  const root = tmp();
  put(root, 'captures/x.md', 'first\n');
  const a = archiveNote(root, 'captures/x.md', { reason: 'one' });
  put(root, 'captures/x.md', 'second\n');
  const b = archiveNote(root, 'captures/x.md', { reason: 'two' });
  assert.notEqual(a.to, b.to);
  assert.equal(fs.readFileSync(path.join(root, a.to), 'utf8'), 'first\n');
  assert.equal(fs.readFileSync(path.join(root, b.to), 'utf8'), 'second\n');
});

test('nothing under .mg-archive/ is found by search, by the vault walk or by the review of old notes', async () => {
  const root = tmp();
  const data = tmp();
  put(root, 'notes/live.md', '# Live\n\nThe zebra crossing is on the left.\n');
  put(root, `${ARCHIVE_DIR}/captures/old.md`, '# Old\n\nThe zebra crossing was on the right.\n');
  age(path.join(root, `${ARCHIVE_DIR}/captures/old.md`), 400);
  const backend = createBackend({ vaultRoot: root, dataDir: data, autoEmbed: false });
  await backend.reindex({ full: true });
  const hits = await backend.search('zebra crossing');
  assert.deepEqual(hits.map((h) => h.path), ['notes/live.md']);
  assert.ok(!walk(root, []).some((f) => f.rel.startsWith(ARCHIVE_DIR)), 'the vault walk skips the archive');
  assert.ok(!JSON.stringify(review(root, { days: 1 })).includes(ARCHIVE_DIR), 'review does not offer archived notes');
  backend.close?.();
});

// ---- memory_capture with a key --------------------------------------------------------------------------------------------

test('a capture with a key archives the older capture of the same key, records supersedes, and leaves other keys and unkeyed notes alone', () => {
  const root = tmp();
  const kg = kgOf(root);
  const other = kg.capture('The search service uses Redis.', { kind: 'fact', key: 'search.database' });
  const plain = kg.capture('Remember the freeze.', { kind: 'note' });
  const first = kg.capture('The billing service stores its data in MySQL.', { kind: 'fact', key: 'billing.database' });
  const firstBytes = sha(path.join(root, first.path));
  assert.match(fs.readFileSync(path.join(root, first.path), 'utf8'), /^key: billing\.database$/m);
  const second = kg.capture('The billing service stores its data in Postgres.', { kind: 'fact', key: 'billing.database' });
  assert.deepEqual(second.replaced, [first.path]);
  assert.ok(!fs.existsSync(path.join(root, first.path)), 'the older capture is no longer a live note');
  assert.equal(sha(path.join(root, `${ARCHIVE_DIR}/${first.path}`)), firstBytes, 'archived byte for byte');
  assert.match(fs.readFileSync(path.join(root, second.path), 'utf8'), new RegExp(`^supersedes: ${first.path.replace(/[.]/g, '\\.')}$`, 'm'));
  assert.ok(fs.existsSync(path.join(root, other.path)) && fs.existsSync(path.join(root, plain.path)), 'another key and an unkeyed note are untouched');
  assert.equal(listArchived(root)[0].replacedBy, second.path);
});

test('a capture with no key answers as before: a path and an id, nothing moved', () => {
  const root = tmp();
  const kg = kgOf(root);
  kg.capture('The billing service uses MySQL.', { kind: 'fact' });
  const r = kg.capture('The billing service uses Postgres.', { kind: 'fact' });
  assert.deepEqual(Object.keys(r).sort(), ['id', 'path']);
  assert.ok(!fs.existsSync(path.join(root, ARCHIVE_DIR)));
});

test('a key must be lower case letters, digits, dot, dash or underscore, up to 80 characters', () => {
  const kg = kgOf(tmp());
  for (const bad of ['Billing.Database', 'has space', '', 'x'.repeat(81), '../etc', 'a/b']) assert.throws(() => kg.capture('Some text for the note.', { key: bad }), /key must be/, JSON.stringify(bad));
  assert.doesNotThrow(() => kg.capture('Some text for the note.', { key: 'billing.database_v2-x' }));
});

test('through the tool: the same key with the same text changes nothing, and a new text with the key replaces the old note', async () => {
  const root = tmp();
  const backend = createBackend({ vaultRoot: root, dataDir: tmp(), autoEmbed: false });
  const call = async (args) => JSON.parse((await callTool(backend, 'memory_capture', args)).content[0].text);
  const a = await call({ text: 'The billing service stores its data in MySQL.', kind: 'fact', key: 'billing.database' });
  assert.equal(a.saved, true);
  const same = await call({ text: 'The billing service stores its data in MySQL.', kind: 'fact', key: 'billing.database' });
  assert.equal(same.saved, false);
  assert.equal(same.existing, true);
  assert.ok(!fs.existsSync(path.join(root, ARCHIVE_DIR)), 'nothing was archived');
  const b = await call({ text: 'The billing service stores its data in Postgres.', kind: 'fact', key: 'billing.database' });
  assert.deepEqual(b.replaced, [a.path]);
  assert.ok(fs.existsSync(path.join(root, ARCHIVE_DIR, a.path)));
  backend.close?.();
});

test('the tool list says what the new parameters are, and keeps the rule that a tool which ends or archives but never deletes is not destructive', () => {
  const capture = OPTIONAL_TOOLS.find((t) => t.name === 'memory_capture');
  const add = OPTIONAL_TOOLS.find((t) => t.name === 'memory_kg_add');
  assert.equal(capture.inputSchema.properties.key.type, 'string');
  assert.equal(add.inputSchema.properties.multi.type, 'boolean');
  for (const t of [capture, add]) {
    assert.equal(t.annotations.destructiveHint, false, `${t.name} can end an earlier fact or archive an earlier note, and deletes nothing: the same rule the contract applies to memory_kg_invalidate`);
    assert.equal(t.annotations.idempotentHint, true);
  }
  assert.match(capture.description, /key/);
  assert.match(add.description, /ends|ended/);
});

// ---- prune: the by-hand clean-up of one-off notes -------------------------------------------------------------------------

function pruneVault() {
  const root = tmp();
  const kg = kgOf(root);
  const files = {};
  files.oldNote = kg.capture('Today I am debugging the billing service.', { kind: 'note' }).path;
  files.youngNote = kg.capture('Remember to ask the platform team.', { kind: 'note' }).path;
  files.oldFact = kg.capture('The billing service listens on port 3001.', { kind: 'fact' }).path;
  files.oldDecision = kg.capture('We chose Postgres.', { kind: 'decision' }).path;
  files.linked = kg.capture('Notes about the freeze window, written once.', { kind: 'note' }).path;
  put(root, 'notes/outside.md', '# Outside\n\nAn old note that is not a capture.\n');
  put(root, 'notes/index.md', `# Index\n\nSee [[${path.basename(files.linked, '.md')}]] for the freeze.\n`);
  for (const rel of [files.oldNote, files.oldFact, files.oldDecision, files.linked, 'notes/outside.md']) age(path.join(root, rel), 200);
  return { root, files };
}

test('prune lists only one-off notes older than the limit that nobody links to, and a preview writes nothing', () => {
  const { root, files } = pruneVault();
  const before = hashDir(root);
  const r = prune(root, { days: 90 });
  assert.deepEqual(r.candidates.map((c) => c.path), [files.oldNote]);
  assert.equal(r.applied, false);
  assert.equal(hashDir(root), before, 'the vault is byte for byte as it was');
  assert.deepEqual(pruneCandidates(root, { days: 90 }).map((c) => c.path), [files.oldNote]);
  assert.deepEqual(pruneCandidates(root, { days: 300 }), [], 'nothing is that old');
});

test('prune --apply archives them as one batch, and restoring the batch gives the vault back byte for byte', () => {
  const { root, files } = pruneVault();
  const before = hashDir(root, [ARCHIVE_DIR]);
  const r = prune(root, { days: 90, apply: true });
  assert.equal(r.archived, 1);
  assert.ok(r.batch);
  assert.ok(!fs.existsSync(path.join(root, files.oldNote)));
  assert.ok(fs.existsSync(path.join(root, files.youngNote)) && fs.existsSync(path.join(root, files.oldFact)) && fs.existsSync(path.join(root, files.oldDecision)) && fs.existsSync(path.join(root, files.linked)));
  const back = restoreArchived(root, { batch: r.batch, apply: true });
  assert.equal(back.restored.length, 1);
  assert.equal(hashDir(root, [ARCHIVE_DIR]), before);
});

// ---- the command line -----------------------------------------------------------------------------------------------------

function mg(root, args) {
  const home = tmp();
  const r = spawnSync(process.execPath, ['--no-warnings', MG, 'memory', ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, MG_MEMORY_VAULT: root, MG_MEMORY_EMBED_MODEL: '' } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test('mg memory prune, archive list and archive restore work through the command line, preview first', () => {
  const { root, files } = pruneVault();
  const preview = mg(root, ['prune', '--days', '90', '--json']);
  assert.equal(preview.code, 0, preview.err);
  assert.equal(JSON.parse(preview.out).candidates.length, 1);
  assert.ok(fs.existsSync(path.join(root, files.oldNote)));
  const done = mg(root, ['prune', '--days', '90', '--apply', '--json']);
  assert.equal(done.code, 0, done.err);
  const batch = JSON.parse(done.out).batch;
  assert.ok(!fs.existsSync(path.join(root, files.oldNote)));
  const list = mg(root, ['archive', 'list', '--json']);
  assert.equal(JSON.parse(list.out).entries.length, 1);
  const dry = mg(root, ['archive', 'restore', '--batch', batch, '--json']);
  assert.equal(JSON.parse(dry.out).applied, false);
  assert.ok(!fs.existsSync(path.join(root, files.oldNote)), 'a restore preview moves nothing');
  const back = mg(root, ['archive', 'restore', '--batch', batch, '--apply', '--json']);
  assert.equal(back.code, 0, back.err);
  assert.ok(fs.existsSync(path.join(root, files.oldNote)));
});

test('mg memory status reminds, once per vault, when one-off notes are old, says nothing when there are none, and writes nothing', () => {
  const { root } = pruneVault();
  const before = hashDir(root);
  const withOld = mg(root, ['status']);
  assert.equal(withOld.code, 0, withOld.err);
  assert.match(withOld.out, /1 one-off note not touched for 90 days: mg memory prune shows it/);
  assert.equal(withOld.out.split('\n').filter((l) => /one-off note/.test(l)).length, 1);
  assert.equal(hashDir(root), before, 'status wrote nothing');
  const clean = tmp();
  kgOf(clean).capture('A fresh one-off note.', { kind: 'note' });
  assert.doesNotMatch(mg(clean, ['status']).out, /one-off note/);
});
