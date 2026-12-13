// plan: plans/261116-memory-core-followup/plan.md (Phase 2, approved: APPROVE: build 261116-memory-core-followup)
//
// Conformance cases for the `capture` capability (docs/memory-contract.md). A backend that lists `capture` must store each
// captured text as a markdown note inside the vault, so that losing the search index loses nothing. The cases check
// behaviour, not the layout of the note: the note's text, where it lives, and what happens when the index is rebuilt.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { settled } from './cases.mjs';

/** Map of vault-relative path to content hash for every file under `root`. */
export function fileMap(root) {
  const out = new Map();
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r);
      else out.set(r, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, r))).digest('hex'));
    }
  };
  walk('');
  return out;
}

const added = (before, after) => [...after.keys()].filter((k) => !before.has(k));
const changed = (before, after) => [...before.keys()].filter((k) => after.has(k) && after.get(k) !== before.get(k));
const top = async (b, q, n = 5) => (await b.search(q, { limit: n })).map((r) => r.path);

/** @type {{id: string, name: string, run: (env: object) => Promise<void>}[]} */
export const CAPTURE_CASES = [
  { id: 'capture-returns-id-and-path', name: 'capture returns an id and a note path under captures/', async run({ backend }) {
    const r = await backend.capture('The deploy window for project Zenith is Friday night.', { source: 'chat:42' });
    assert.equal(typeof r.id, 'string');
    assert.ok(r.id.length > 0);
    assert.match(r.path, /^captures\/[^/]+\.md$/);
  } },
  { id: 'capture-note-has-the-text-verbatim', name: 'the note holds the captured text exactly, including accents and line breaks', async run({ backend }) {
    const text = 'Dòng một: cổng staging là 8443.\nDòng hai: người phụ trách là Linh.\n\n  Indented line and “quotes”.';
    const r = await backend.capture(text);
    const g = await backend.get(r.path);
    assert.ok(g, 'the returned path can be read with get');
    assert.ok(g.content.includes(text), 'the text appears unchanged in the note');
  } },
  { id: 'capture-source-is-recorded', name: 'the source label is kept with the capture', async run({ backend }) {
    const r = await backend.capture('Remember the migration checklist.', { source: 'conversation:abc-123' });
    assert.ok((await backend.get(r.path)).content.includes('conversation:abc-123'));
  } },
  { id: 'capture-searchable-immediately', name: 'a capture is found by search without a separate reindex', async run({ backend }) {
    const r = await backend.capture('The zxqjwvplatypus rollout is scheduled for March.');
    assert.ok((await top(backend, 'zxqjwvplatypus', 5)).includes(r.path));
  } },
  { id: 'capture-survives-index-loss', name: 'after the index is lost and rebuilt from markdown, the capture is still found and readable', async run({ backend, reopenFresh }) {
    const text = 'The kqvzmarmot incident was caused by a full disk.';
    const r = await backend.capture(text, { source: 'chat:7' });
    const fresh = await reopenFresh();
    await fresh.reindex({ full: true });
    await settled(fresh);
    assert.ok((await top(fresh, 'kqvzmarmot', 5)).includes(r.path), 'found through a brand new index');
    assert.ok((await fresh.get(r.path)).content.includes(text));
  } },
  { id: 'capture-twice-keeps-both', name: 'capturing the same text twice keeps two separate notes', async run({ backend }) {
    const a = await backend.capture('Same words, captured two times.');
    const b = await backend.capture('Same words, captured two times.');
    assert.notEqual(a.id, b.id);
    assert.notEqual(a.path, b.path);
    assert.ok(await backend.get(a.path));
    assert.ok(await backend.get(b.path));
  } },
  { id: 'capture-rejects-empty', name: 'empty or blank text is rejected and writes nothing', async run({ backend, vault }) {
    const before = fileMap(vault);
    for (const t of ['', '   ', '\n\t\n']) await assert.rejects(async () => backend.capture(t), `capture(${JSON.stringify(t)})`);
    assert.deepEqual(added(before, fileMap(vault)), []);
  } },
  { id: 'capture-only-writes-under-captures', name: 'a hostile source label cannot move the note or touch other files', async run({ backend, vault }) {
    const before = fileMap(vault);
    for (const source of ['../../outside', '..\\..\\outside', '/etc/passwd', 'a\nb: injected\n---\nid: hacked', 'x'.repeat(5000)]) {
      const r = await backend.capture('Harmless text for a hostile label.', { source });
      assert.match(r.path, /^captures\/[^/]+\.md$/, `path for source ${JSON.stringify(source.slice(0, 20))}`);
    }
    const after = fileMap(vault);
    assert.ok(added(before, after).every((p) => p.startsWith('captures/')), `files added outside captures/: ${added(before, after).filter((p) => !p.startsWith('captures/'))}`);
    assert.deepEqual(changed(before, after), [], 'no existing note was modified');
    assert.ok(!fs.existsSync(path.join(path.dirname(vault), 'outside.md')));
  } },
  { id: 'capture-does-not-modify-existing-notes', name: 'a capture leaves every existing note untouched', async run({ backend, vault }) {
    const before = fileMap(vault);
    await backend.capture('A note about something else entirely.');
    assert.deepEqual(changed(before, fileMap(vault)), []);
  } },
  { id: 'capture-large-text', name: 'a long capture is stored and read back whole', async run({ backend }) {
    const text = `${'Đây là một dòng dài về hệ thống. '.repeat(1500)}CUỐI`;
    const r = await backend.capture(text);
    assert.ok((await backend.get(r.path)).content.includes(text));
  } },
  { id: 'capture-refuses-secrets', name: 'a capture that looks like a credential is refused and nothing is written', async run({ backend, vault }) {
    // Assembled here so this file holds no secret (it is part of the engine tree, which is scanned for them).
    const credential = ['gh', 'o_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('');
    const before = fileMap(vault);
    await assert.rejects(async () => backend.capture(`The zxqjrefusedcanary bot logs in with ${credential} every night.`), /secret|refused/i);
    await assert.rejects(async () => backend.capture('harmless text', { source: credential }), /secret|refused/i);
    const after = fileMap(vault);
    assert.deepEqual([...after.keys()].filter((p) => !before.has(p) && !p.startsWith('logs/')), [], 'no note was written (an audit log under logs/ is not a note)');
    assert.deepEqual(await backend.search('zxqjrefusedcanary', { limit: 5 }), [], 'and nothing about it is searchable');
  } },
];

if (CAPTURE_CASES.length > 12) throw new Error(`the capture suite is capped at 12 cases, has ${CAPTURE_CASES.length}`);
