// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C1): a long note comes back in pieces that add up to the note.
// living-docs-exempt — test of scripts/memory-core/mcp-server.mjs, no docs/features doc tracks it.
//
// Measured 2026-12-01 before the change: memory_get returned a 540,008 character note whole (the tool result was 540,082 characters, about 135,000 tokens), with no hint of its size.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackend } from '../tier0/index.mjs';
import { callTool, DEFAULT_GET_CHARS } from '../mcp-server.mjs';

const BIG = `# Big\n\n${'lorem ipsum dolor sit amet '.repeat(20000)}\n`;
const SMALL = '# Small\n\nA short note about the zebra rollout.\n';
const EMOJI = `# Emoji\n\n${'a😀b'.repeat(40)}\n`;
const VI = `# Hướng dẫn\n\n${'Cách cài đặt máy chủ và cấu hình tường lửa. '.repeat(500)}\n`;

async function vault() {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-get-'));
  const root = path.join(tmp, 'vault');
  fs.mkdirSync(root);
  for (const [name, text] of Object.entries({ 'big.md': BIG, 'small.md': SMALL, 'emoji.md': EMOJI, 'vi.md': VI })) fs.writeFileSync(path.join(root, name), text);
  const backend = createBackend({ vaultRoot: root, dataDir: path.join(tmp, 'data') });
  await backend.reindex({ full: true });
  return { backend, done: async () => { await backend.close(); fs.rmSync(tmp, { recursive: true, force: true }); } };
}
const get = async (backend, args) => {
  const r = await callTool(backend, 'memory_get', args);
  return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text);
};

async function walk(backend, p, maxChars) {
  let out = '';
  let calls = 0;
  let offset = 0;
  for (;;) {
    const piece = await get(backend, { path: p, max_chars: maxChars, offset });
    calls++;
    out += piece.content;
    if (!piece.truncated) return { out, calls };
    assert.ok(piece.next_offset > offset, 'every piece moves forward');
    offset = piece.next_offset;
    assert.ok(calls < 100000, 'the walk ends');
  }
}

test('the 540,008 character note is not returned whole: 20,000 characters, its size, and where to go on', async () => {
  const v = await vault();
  try {
    assert.equal(BIG.length, 540008);
    const g = await get(v.backend, { path: 'big.md' });
    assert.equal(g.content.length, DEFAULT_GET_CHARS);
    assert.deepEqual([g.total_chars, g.offset, g.truncated, g.next_offset], [540008, 0, true, DEFAULT_GET_CHARS]);
    assert.equal(g.path, 'big.md');
    assert.ok(g.mtime, 'the other fields of the note are kept');
  } finally { await v.done(); }
});

test('walking the pieces by next_offset gives back the note exactly, for ASCII, Vietnamese and emoji, at any piece size', async () => {
  const v = await vault();
  try {
    const big = await walk(v.backend, 'big.md', DEFAULT_GET_CHARS);
    assert.equal(big.out, BIG);
    assert.equal(big.calls, Math.ceil(540008 / DEFAULT_GET_CHARS));
    assert.equal((await walk(v.backend, 'vi.md', 777)).out, VI);
    assert.equal((await walk(v.backend, 'emoji.md', 7)).out, EMOJI, 'a piece never cuts the emoji in half');
    assert.equal((await walk(v.backend, 'emoji.md', 1)).out, EMOJI, 'even a piece of one character moves forward over an emoji');
  } finally { await v.done(); }
});

test('a short note comes whole, says so, and a note that does not exist is still null', async () => {
  const v = await vault();
  try {
    const s = await get(v.backend, { path: 'small.md' });
    assert.equal(s.content, SMALL);
    assert.deepEqual([s.total_chars, s.truncated], [SMALL.length, false]);
    assert.equal('next_offset' in s, false);
    assert.equal(await get(v.backend, { path: 'nope.md' }), null);
    assert.equal(await get(v.backend, { path: '../outside.md' }), null);
  } finally { await v.done(); }
});

test('a bad max_chars or offset is refused with a sentence, not guessed', async () => {
  const v = await vault();
  try {
    for (const args of [{ max_chars: 0 }, { max_chars: 200001 }, { max_chars: 1.5 }, { max_chars: 'many' }, { offset: -1 }, { offset: 2.5 }]) {
      const r = await get(v.backend, { path: 'small.md', ...args });
      assert.match(r.error, /max_chars|offset/, JSON.stringify(args));
    }
    assert.equal((await get(v.backend, { path: 'small.md', offset: 100000 })).content, '', 'an offset past the end is an empty piece, not an error');
  } finally { await v.done(); }
});
