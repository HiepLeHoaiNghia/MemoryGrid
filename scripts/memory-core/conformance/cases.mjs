// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 4, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Conformance cases for docs/memory-contract.md (contract 1.0). Every case gets a fresh fixture vault and a
// fresh backend through `env`, so no case can influence another. Backend functions may be sync or async, so
// every call is awaited. Cases only use the contract's public functions; the only filesystem access is to
// build the fixture and to check what the backend must not touch.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const KNOWN_CAPABILITIES = ['semantic', 'capture', 'kg', 'hub'];
/** Capabilities that have conformance cases in this suite. Others a backend lists are reported as unverified. */
export const VERIFIED_CAPABILITIES = ['semantic', 'capture', 'kg'];

export const FIXTURE = {
  'notes/alpha.md': '# Alpha deployment\n\nHow to deploy the zebra service with a rolling restart. The zebra needs a health check.\n',
  'notes/beta.md': '# Hướng dẫn cài đặt\n\nCách cài đặt máy chủ và cấu hình tường lửa cho hệ thống nội bộ.\n',
  'notes/gamma.md': '# Soup\n\nA recipe for noodle soup with herbs and lime. Nothing about servers.\n',
  'docs/delta.md': '# Stripes\n\nzebra stripes migration notes. zebra zebra.\n',
  'docs/épsilon.md': '# Épsilon\n\nCafé résumé naïve — unicode filename and body about quokka habitats.\n',
  'docs/nested/deep/zeta.md': '# Zeta\n\nA deeply nested note that mentions the quokka as well.\n',
  'notes/not-markdown.txt': 'zebra in a text file that is not part of the vault index\n',
};

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function snapshot(root) {
  const out = [];
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r);
      else out.push(`${r}:${fs.statSync(path.join(root, r)).mtimeMs}:${sha(fs.readFileSync(path.join(root, r)))}`);
    }
  };
  walk('');
  return out.sort().join('\n');
}

const top = async (b, q, n = 5) => (await b.search(q, { limit: n })).map((r) => r.path);

/**
 * A backend may finish vector work in the background after `reindex` returns (docs/memory-contract.md). Waits
 * until `capabilities().index_staleness.pending_vectors` is 0 or absent; cases that compare results across a
 * rebuild call this so they compare finished indexes, not half-built ones.
 */
export async function settled(b, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const pending = (await b.capabilities()).index_staleness?.pending_vectors ?? 0;
    if (pending === 0) return;
    if (Date.now() > deadline) throw new Error(`still ${pending} vectors pending after ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** @type {{id: string, name: string, run: (env: object) => Promise<void>}[]} */
export const CASES = [
  // --- search ---
  { id: 'search-shape', name: 'each result has a vault path, a finite score and a snippet string', async run({ backend }) {
    const r = await backend.search('zebra');
    assert.ok(r.length > 0, 'a word in the vault finds something');
    for (const x of r) {
      assert.equal(typeof x.path, 'string');
      assert.ok(Number.isFinite(x.score), `score ${x.score}`);
      assert.equal(typeof x.snippet, 'string');
    }
  } },
  { id: 'search-finds-known-word', name: 'a word that is in the vault finds the files that contain it', async run({ backend }) {
    const found = await top(backend, 'zebra', 10);
    assert.ok(found.includes('notes/alpha.md') && found.includes('docs/delta.md'), found.join(','));
  } },
  { id: 'search-only-markdown-vault', name: 'files outside the markdown vault are never returned', async run({ backend }) {
    assert.ok(!(await top(backend, 'zebra', 10)).includes('notes/not-markdown.txt'));
  } },
  { id: 'search-ordered-best-first', name: 'results are ordered by score, best first', async run({ backend }) {
    const s = (await backend.search('zebra', { limit: 10 })).map((r) => r.score);
    for (let i = 1; i < s.length; i++) assert.ok(s[i - 1] >= s[i], `score ${s[i - 1]} before ${s[i]}`);
  } },
  { id: 'search-limit', name: 'limit caps the number of results and 0 returns none', async run({ backend }) {
    assert.ok((await backend.search('zebra', { limit: 1 })).length <= 1);
    assert.equal((await backend.search('zebra', { limit: 0 })).length, 0);
    assert.ok((await backend.search('zebra', { limit: 2 })).length <= 2);
  } },
  { id: 'search-unique-paths', name: 'a path appears at most once', async run({ backend }) {
    const p = await top(backend, 'zebra quokka noodle', 10);
    assert.equal(new Set(p).size, p.length);
  } },
  { id: 'search-paths-exist', name: 'every returned path exists and is readable with get', async run({ backend }) {
    for (const p of await top(backend, 'zebra quokka noodle', 10)) assert.ok(await backend.get(p), `${p} was returned but get() cannot read it`);
  } },
  { id: 'search-snippet-length', name: 'a snippet is at most 400 characters', async run({ backend }) {
    for (const r of await backend.search('zebra', { limit: 10 })) assert.ok(r.snippet.length <= 400, `${r.snippet.length} chars`);
  } },
  { id: 'search-empty-query', name: 'an empty or whitespace query returns nothing', async run({ backend }) {
    for (const q of ['', '   ', '\n\t']) assert.deepEqual(await backend.search(q), []);
  } },
  { id: 'search-no-match', name: 'a query that matches nothing returns nothing', async run({ backend }) {
    assert.deepEqual(await backend.search('qqqxzjvvwk'), []);
  } },
  { id: 'search-nonsense-does-not-throw', name: 'odd input returns a list instead of throwing', async run({ backend }) {
    const odd = ['"((*', 'AND OR NOT NEAR', '!!!???---', 'x'.repeat(20000), '漢字かな カタカナ العربية', 'a\u0000b', "' OR 1=1 --", 'zebra '.repeat(500)];
    for (const q of odd) assert.ok(Array.isArray(await backend.search(q)), `query ${JSON.stringify(q.slice(0, 20))}`);
  } },
  { id: 'search-vietnamese', name: 'a Vietnamese query finds the Vietnamese note', async run({ backend }) {
    assert.ok((await top(backend, 'cài đặt máy chủ', 3)).includes('notes/beta.md'));
  } },
  { id: 'search-accented-path', name: 'a note with accents in its path can be found and read', async run({ backend }) {
    const p = await top(backend, 'quokka', 10);
    assert.ok(p.includes('docs/épsilon.md'), p.join(','));
    assert.ok(await backend.get('docs/épsilon.md'));
  } },
  { id: 'search-path-prefix', name: 'filter.path_prefix keeps only matching paths', async run({ backend }) {
    const r = await backend.search('zebra', { limit: 10, filter: { path_prefix: 'docs/' } });
    assert.ok(r.length > 0);
    assert.ok(r.every((x) => x.path.startsWith('docs/')));
    assert.deepEqual(await backend.search('zebra', { filter: { path_prefix: 'nope/' } }), []);
  } },
  { id: 'search-does-not-write', name: 'search, get and capabilities leave the vault untouched', async run({ backend, vault }) {
    const before = snapshot(vault);
    await backend.search('zebra'); await backend.get('notes/alpha.md'); await backend.capabilities();
    assert.equal(snapshot(vault), before);
  } },
  // --- get ---
  { id: 'get-exact-content', name: 'get returns the file exactly as stored', async run({ backend, vault }) {
    const g = await backend.get('notes/beta.md');
    assert.equal(g.path, 'notes/beta.md');
    assert.equal(g.content, fs.readFileSync(path.join(vault, 'notes/beta.md'), 'utf8'));
    assert.ok(!Number.isNaN(Date.parse(g.mtime)));
  } },
  { id: 'get-missing', name: 'get of a missing file is null', async run({ backend }) {
    assert.equal(await backend.get('notes/nope.md'), null);
  } },
  { id: 'get-rejects-traversal', name: 'get never reads outside the vault', async run({ backend }) {
    for (const p of ['../secret.md', 'notes/../../secret.md', '/etc/passwd', 'C:\\Windows\\win.ini', '..\\secret.md', 'notes/\u0000alpha.md']) {
      assert.equal(await backend.get(p), null, `get(${JSON.stringify(p)})`);
    }
  } },
  // --- reindex ---
  { id: 'reindex-shape', name: 'reindex reports indexed, removed, skipped and duration', async run({ backend }) {
    const r = await backend.reindex({ full: true });
    for (const k of ['indexed', 'removed', 'skipped', 'duration_ms']) assert.ok(Number.isInteger(r[k]) && r[k] >= 0, `${k}=${r[k]}`);
    assert.ok(r.indexed >= Object.keys(FIXTURE).filter((f) => f.endsWith('.md')).length);
  } },
  { id: 'reindex-idempotent', name: 'a second reindex changes nothing', async run({ backend }) {
    const before = await top(backend, 'zebra', 10);
    const r = await backend.reindex();
    assert.equal(r.indexed, 0);
    assert.equal(r.removed, 0);
    assert.deepEqual(await top(backend, 'zebra', 10), before);
  } },
  { id: 'reindex-picks-up-new-file', name: 'a new note is found after reindex of that path', async run({ backend, write }) {
    write('notes/new.md', '# New\n\nplatypus migration checklist\n');
    await backend.reindex({ paths: ['notes/new.md'] });
    assert.ok((await top(backend, 'platypus')).includes('notes/new.md'));
  } },
  { id: 'reindex-picks-up-edit', name: 'an edited note is found by its new words and not by the old topic', async run({ backend, write }) {
    // The heading changes too: a semantic backend would rightly keep matching "noodle" to a note still titled "Soup".
    write('notes/gamma.md', '# Aquarium\n\naxolotl tank maintenance\n');
    await backend.reindex();
    assert.ok((await top(backend, 'axolotl')).includes('notes/gamma.md'));
    assert.ok(!(await top(backend, 'noodle', 10)).includes('notes/gamma.md'));
  } },
  { id: 'reindex-removes-deleted', name: 'a deleted note is gone after reindex', async run({ backend, remove }) {
    remove('docs/delta.md');
    const r = await backend.reindex();
    assert.ok(r.removed >= 1);
    assert.ok(!(await top(backend, 'zebra', 10)).includes('docs/delta.md'));
  } },
  { id: 'search-never-returns-deleted-path', name: 'a note deleted without reindex is never returned', async run({ backend, remove }) {
    assert.ok((await top(backend, 'zebra', 10)).includes('docs/delta.md'), 'precondition: the note is found before it is deleted');
    remove('docs/delta.md');
    assert.ok(!(await top(backend, 'zebra', 10)).includes('docs/delta.md'));
  } },
  { id: 'rebuild-equivalence', name: 'a rebuild from markdown alone gives the same top results', async run({ backend, reopenFresh }) {
    const qs = ['zebra', 'cài đặt máy chủ', 'quokka', 'noodle soup'];
    const before = [];
    for (const q of qs) before.push(new Set(await top(backend, q, 5)));
    const rebuilt = await reopenFresh();
    await rebuilt.reindex({ full: true });
    await settled(rebuilt);
    for (const [i, q] of qs.entries()) assert.deepEqual(new Set(await top(rebuilt, q, 5)), before[i], `query ${q}`);
  } },
  // --- capabilities ---
  { id: 'capabilities-shape', name: 'capabilities describes contract version, backend and capability list', async run({ backend }) {
    const c = await backend.capabilities();
    assert.match(c.contract_version, /^1\.\d+$/);
    assert.equal(typeof c.backend, 'string');
    assert.ok(Array.isArray(c.capabilities));
    assert.ok(c.capabilities.every((x) => KNOWN_CAPABILITIES.includes(x)), `unknown capability in ${c.capabilities}`);
  } },
  { id: 'capabilities-staleness-honest', name: 'index_staleness counts files changed since the last reindex', async run({ backend, write }) {
    assert.equal((await backend.capabilities()).index_staleness.pending_files, 0);
    write('notes/fresh.md', '# Fresh\n\nnot indexed yet\n');
    assert.ok((await backend.capabilities()).index_staleness.pending_files >= 1);
    await backend.reindex();
    assert.equal((await backend.capabilities()).index_staleness.pending_files, 0);
  } },
  { id: 'capabilities-semantic-declares-model', name: 'a backend that lists semantic names its embedding model', async run({ backend }) {
    const c = await backend.capabilities();
    if (!c.capabilities.includes('semantic')) return;
    assert.equal(typeof c.embedding?.model, 'string');
    assert.equal(typeof c.embedding?.multilingual, 'boolean');
  } },
];

if (CASES.length > 30) throw new Error(`conformance suite is capped at 30 cases, has ${CASES.length}`);
