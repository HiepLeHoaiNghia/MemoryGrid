// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 5, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Tier-0 memory backend (docs/memory-contract.md, contract 1.0). Keyword search over a vault of markdown
// files with SQLite FTS5, using only what ships with Node: no server, no model download, no install.
// The index is derived data; `reindex({full: true})` rebuilds it from the files.
//
// Optional semantic layer: pass `embedder: { model, multilingual, embed(texts) -> number[][] }`. Vectors are
// computed in the background after the keyword index is already usable, newest-edited files first, and the
// work survives a restart because each vector is stored with the hash of the text it was computed from and
// the model that computed it. Changing the model re-embeds only vectors, never the keyword index. If the
// embedder fails at query time, search falls back to keywords.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { explainSqliteError } from '../node-min.mjs';
import { execFile, execFileSync } from 'node:child_process';
import { createNotes } from '../notes.mjs';
import { promisify } from 'node:util';
import { isIdentifierLookup } from './route.mjs';
import { createCaptureKg } from './capture-kg.mjs';

const execFileAsync = promisify(execFile);

/** Runs `fn`, and again after a short pause while SQLite says the database is locked or busy, for at most `waitMs`. Any other error is raised at once. */
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function retryWhileLocked(fn, waitMs = 8000) {
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      return fn();
    } catch (e) {
      if (!(e?.errcode === 5 || e?.errcode === 6 || /database is locked|database table is locked|busy/i.test(String(e?.message))) || Date.now() > until) throw e;
      sleepSync(5 + Math.floor(Math.random() * 20));
    }
  }
}

export const CONTRACT_VERSION = '1.1'; // plans/261212-engine-oss-launch/plan.md (Phase 2): optional `key` on memory_capture, optional `multi` on memory_kg_add (docs/memory-contract.md, Versioning)
export const SKIP_DIRS = new Set(['.git', 'node_modules', '.worktrees', '.MemoryGrid', '.cache', '.mg-archive', '.obsidian', '.trash']); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 47, T132): exported so the size check of an implicit vault skips what the indexer skips. plans/261212-engine-oss-launch/plan.md (Phase 2): .mg-archive holds replaced and pruned notes, which search must not find. Phase 5: an Obsidian vault keeps the README and CHANGELOG of every plugin in .obsidian/ and the notes deleted in the app in .trash/; neither is a note of the person
const MAX_FILE_BYTES = 1_000_000;
const MAX_QUERY_TOKENS = 40;
const WORD = /[\p{L}\p{N}_]+/gu;
const EMBED_BATCH = 16;
const RRF_K = 60;
const CANDIDATES = 50;
const SHORT_QUERY_WORDS = 3;
// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3b): the keyword ranking is BM25 computed here, not FTS5 bm25(), whose idf counts a word that is in more than half of the notes for about nothing and whose k1 is fixed at 1.2 (reports/keyword-search-cause.md). A word of the title counts TITLE_WEIGHT times, as the old column weight did.
const BM25_K1 = 1.5;
const BM25_B = 0.75;
const TITLE_WEIGHT = 3;
const FTS_WORD = /[\p{L}\p{N}]+/gu;
const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase()); // what SQLite LIKE ignores the case of
function countWords(text) {
  let n = 0;
  for (const _ of String(text).normalize('NFC').matchAll(FTS_WORD)) n++;
  return n;
}

/** Query terms: lowercase words of at least `minLen` code points, unique, capped. */
export function queryTokens(text, minLen = 3) {
  const seen = new Set();
  for (const m of String(text).normalize('NFC').toLowerCase().matchAll(WORD)) {
    if ([...m[0]].length >= minLen) seen.add(m[0]);
    if (seen.size >= MAX_QUERY_TOKENS) break;
  }
  return [...seen];
}

/** Vault-relative path with `/` separators, or null when it would leave the vault. */
export function safeRelative(root, rel) {
  if (typeof rel !== 'string' || rel === '' || rel.includes('\0')) return null;
  const normalized = path.posix.normalize(rel.replaceAll('\\', '/'));
  if (normalized.startsWith('/') || normalized === '..' || normalized.startsWith('../') || /^[A-Za-z]:/.test(normalized)) return null;
  const abs = path.resolve(root, normalized);
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return normalized;
}

const realOrSelf = (p) => {
  try { return fs.realpathSync.native(p); } catch { return p; }
};

/**
 * A vault mounted into the index (plan ms-261124-vaults-single-index). Several vaults are scopes over ONE index, not several indexes:
 * scores of separate indexes cannot be compared, and merging their lists by rank cut hybrid hit@10 from 0.899 to 0.192 with 22 vaults
 * (plans/ms-261124-vaults-single-index/reports/split-measurement.md). `name` '' is the single-vault layout, where paths carry no vault name.
 */
function normalizeMounts({ vaultRoot, mounts, include, exclude, respectGitignore }) {
  const list = mounts ?? [{ name: '', root: vaultRoot, include, exclude, respectGitignore, semantic: true, writable: true }];
  return list.map((m) => {
    const root = path.resolve(m.root);
    return { name: m.name ?? '', root, real: realOrSelf(root), include: m.include ?? [], exclude: m.exclude ?? [], respectGitignore: m.respectGitignore ?? true, semantic: m.semantic ?? true, writable: m.writable ?? false };
  });
}

/** How the ranked lists of keyword and vector search become one answer, by search mode. `keyword` is not here: it never asks for vectors. */
const RANKERS = {
  hybrid: ({ keyword, semantic }) => fuse([keyword.map((r) => r.path), semantic.map(([p]) => p)]),
  semantic: ({ semantic }) => semantic,
};

function walkMarkdown(root) {
  const out = [];
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(rel ? `${rel}/${e.name}` : e.name);
      } else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
        out.push(rel ? `${rel}/${e.name}` : e.name);
      }
    }
  }
  return out.sort();
}

function markdownFromGitList(raw) {
  const out = new Set();
  for (const rel of raw.split('\0')) {
    if (rel === '' || !rel.toLowerCase().endsWith('.md')) continue;
    if (rel.split('/').some((seg) => SKIP_DIRS.has(seg))) continue;
    out.add(rel);
  }
  return [...out].sort();
}

const GIT_LIST_ARGS = (root) => ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'];
const GIT_LIST_OPTIONS = { maxBuffer: 256 * 1024 * 1024, timeout: 60_000 };

/**
 * The markdown files of a vault. In a git repository that is what git itself lists: tracked files plus new files that are not
 * ignored. The repository's own `.gitignore` is the one place that says which trees are not notes (`.venv`, vendored packages,
 * run data); a list of directory names kept here would always lag behind it. Without git, or when git fails, the plain walk runs.
 * This one waits for git (80 to 130 ms on the real vault): fine for a script, not for a server's event loop; see `listMarkdownAsync`.
 */
export function listMarkdown(root, { respectGitignore = true } = {}) {
  if (respectGitignore && fs.existsSync(path.join(root, '.git'))) {
    try {
      return markdownFromGitList(execFileSync('git', GIT_LIST_ARGS(root), { ...GIT_LIST_OPTIONS, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8'));
    } catch {
      // not a usable repository: fall through to the walk
    }
  }
  return walkMarkdown(root);
}

/** The same list as `listMarkdown`, with git run in a child process the event loop does not wait on. */
export async function listMarkdownAsync(root, { respectGitignore = true } = {}) {
  if (respectGitignore && fs.existsSync(path.join(root, '.git'))) {
    try {
      const { stdout } = await execFileAsync('git', GIT_LIST_ARGS(root), { ...GIT_LIST_OPTIONS, encoding: 'utf8' });
      return markdownFromGitList(stdout);
    } catch {
      // not a usable repository: fall through to the walk
    }
  }
  return walkMarkdown(root);
}

/**
 * Narrow a file list to the folders a vault asks for (plan ms-261124-engine-scope-allowlist). `include` and `exclude` are folder prefixes
 * relative to the vault, not patterns: a prefix is predictable and needs no matching library. No `include` means everything.
 */
export function inScope(files, { include = [], exclude = [] } = {}) {
  return files.filter((f) => (include.length === 0 || include.some((p) => f.startsWith(p))) && !exclude.some((p) => f.startsWith(p)));
}

/** What a person needs to know about a folder before trusting search over it: files listed, files `.gitignore` hides, files too large to index. */
export function describeVault(root, { respectGitignore = true, include = [], exclude = [] } = {}) {
  const scope = { include, exclude };
  const listed = inScope(listMarkdown(root, { respectGitignore }), scope);
  const everything = inScope(walkMarkdown(root), scope);
  const present = new Set(listed);
  const hidden = respectGitignore && fs.existsSync(path.join(root, '.git')) ? everything.filter((f) => !present.has(f)).length : 0;
  let tooLarge = 0;
  for (const rel of listed) {
    try { if (fs.statSync(path.join(root, rel)).size > MAX_FILE_BYTES) tooLarge++; } catch { /* a file that vanished is not "too large" */ }
  }
  return { files: listed.length, hidden_by_gitignore: hidden, too_large: tooLarge, max_file_bytes: MAX_FILE_BYTES };
}

const SLICE_MS = 25; // how long one slice of a refresh may work before it gives the event loop back
const CHUNK_FILES = 5; // files indexed between two looks at the clock: a changed note costs about 15 ms, so a slice overruns by at most about 75 ms

function titleOf(rel, body) {
  const heading = /^#\s+(.+)$/m.exec(body);
  return `${path.posix.basename(rel, '.md').replace(/[-_]/g, ' ')} ${heading ? heading[1] : ''}`.trim();
}

const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
const unit = (v) => {
  const f = Float32Array.from(v);
  let n = 0;
  for (const x of f) n += x * x;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < f.length; i++) f[i] /= n;
  return f;
};

/** Reciprocal rank fusion of ranked path lists. */
function fuse(lists) {
  const score = new Map();
  for (const list of lists) list.forEach((p, i) => score.set(p, (score.get(p) || 0) + 1 / (RRF_K + i + 1)));
  return [...score.entries()].sort((a, b) => b[1] - a[1]);
}

/**
 * @param {{vaultRoot: string, dataDir: string,
 *          embedder?: {model: string, multilingual: boolean, embedChars?: number, minScore?: number,
 *                      embed: (texts: string[]) => Promise<number[][]>},
 *            `minScore` is the cosine similarity a semantic hit needs before it counts. A vector search always has a
 *            nearest neighbour, so without a floor a nonsense query returns unrelated notes; the right floor depends on
 *            the model and is chosen by measuring (docs/features/memory/memory-core/feature.md).
 *          autoEmbed?: boolean}} opts
 *   `dataDir` holds the derived index and may be deleted at any time. With an `embedder`, vectors are built in the
 *   background after each reindex unless `autoEmbed` is false (then call `embedPending`).
 */
export function createBackend({ vaultRoot, mounts, dataDir, embedder, autoEmbed = true, respectGitignore = true, include = [], exclude = [], mode = 'hybrid' }) {
  if (mode !== 'keyword' && !RANKERS[mode]) throw new Error(`search mode "${mode}" is not hybrid, keyword or semantic`);
  const mountList = normalizeMounts({ vaultRoot, mounts, include, exclude, respectGitignore });
  const named = mountList[0].name !== '';
  const vpath = (m, rel) => (m.name ? `${m.name}/${rel}` : rel);
  /** { mount, rel } for a path of this index, or null: unknown vault, `..`, absolute, or no vault name where one is required. */
  function resolve(virtual) {
    if (typeof virtual !== 'string' || virtual === '') return null;
    const v = virtual.replaceAll('\\', '/');
    if (!named) {
      const rel = safeRelative(mountList[0].root, v);
      return rel ? { mount: mountList[0], rel } : null;
    }
    const i = v.indexOf('/');
    const mount = i > 0 ? mountList.find((m) => m.name === v.slice(0, i)) : undefined;
    const rel = mount ? safeRelative(mount.root, v.slice(i + 1)) : null;
    return rel ? { mount, rel } : null;
  }
  const normVirtual = (virtual) => {
    const r = resolve(virtual);
    return r ? vpath(r.mount, r.rel) : null;
  };
  const listFiles = () => mountList.flatMap((m) => inScope(listMarkdown(m.root, { respectGitignore: m.respectGitignore }), m).map((rel) => vpath(m, rel)));
  const listFilesAsync = async () => (await Promise.all(mountList.map(async (m) => inScope(await listMarkdownAsync(m.root, { respectGitignore: m.respectGitignore }), m).map((rel) => vpath(m, rel))))).flat();
  const noVectors = mountList.filter((m) => m.name && !m.semantic).map((m) => `${m.name}/`);
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'index.sqlite'));
  // Several processes may open the same index (a shared service, a script, a test, and an agent host starts one server per session). WAL lets readers work while one writes,
  // and the timeout makes a second writer wait its turn instead of failing with "database is locked".
  // plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 5): measured 2026-12-03, 8 processes opening one NEW index together: in 17 of 40 tries one of them died with "database is
  // locked". Setting the timeout before the journal mode helped (3 of 40) but not enough: SQLite does not run the wait for a change of journal mode when another connection is changing it too.
  // So the opening is retried for as long as the timeout, only on "locked" or "busy", and any other error is raised at once.
  db.exec('pragma busy_timeout = 8000;');
  retryWhileLocked(() => db.exec('pragma journal_mode = wal;'));
  try {
    retryWhileLocked(() => db.exec(`
    create table if not exists files (path text primary key, mtime_ms integer not null, size integer not null, chash text not null default '');
    create virtual table if not exists docs using fts5(path unindexed, title, body, tokenize = 'unicode61 remove_diacritics 0');
    create table if not exists vecs (path text not null, model text not null, chash text not null, dim integer not null, vec blob not null, primary key (path, model));
    create virtual table if not exists docs_inst using fts5vocab(docs, 'instance');
    create virtual table if not exists docs_row using fts5vocab(docs, 'row');
  `));
    // plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3b): `ntok` is the number of words of a note (title and body), which BM25 needs. An index written before has none: add the column and mark every file as changed, so the next reindex writes them again.
    if (!db.prepare('pragma table_info(files)').all().some((c) => c.name === 'ntok')) {
      try {
        retryWhileLocked(() => db.exec('alter table files add column ntok integer not null default 0; update files set mtime_ms = -1;'));
      } catch (e) {
        if (!/duplicate column/i.test(String(e?.message))) throw e; // another process added it first
      }
    }
  } catch (e) {
    throw explainSqliteError(e); // plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, E1): Node 22.13 to 22.15 died here with "no such module: fts5"
  }

  const embedChars = embedder?.embedChars ?? 1200;
  const embedTextOf = (rel, body) => `${titleOf(rel, body)}\n${body.slice(0, embedChars)}`;

  const insertFile = db.prepare('insert or replace into files (path, mtime_ms, size, chash, ntok) values (?, ?, ?, ?, ?)');
  const deleteFile = db.prepare('delete from files where path = ?');
  const deleteDoc = db.prepare('delete from docs where path = ?');
  const deleteVec = db.prepare('delete from vecs where path = ?');
  const insertDoc = db.prepare('insert into docs (path, title, body) values (?, ?, ?)');
  const knownFiles = () => new Map(db.prepare('select path, mtime_ms, size from files').all().map((r) => [r.path, r]));

  const isLinkedSkillDoc = (rel, abs, real) => {
    if (!/^skills-learned\/[^/]+\/SKILL\.md$/.test(rel.split(path.sep).join('/'))) return false;
    const folder = path.dirname(abs);
    try {
      if (!fs.lstatSync(folder).isSymbolicLink()) return false;
      return real === path.join(fs.realpathSync.native(folder), 'SKILL.md');
    } catch {
      return false;
    }
  };

  /**
   * The file's stat, or null. With `checkReal` a symlink that leads out of its vault counts as no file at all.
   * One exception, for a read only (`linkedSkill`): `skills-learned/<name>/SKILL.md` where <name> is a link the owner made and the real file is that very SKILL.md
   * of the folder it points to (skills.mjs lists such a skill, so its text must open). A linked note, another file of the linked folder, or a SKILL.md that is itself
   * a link out of the folder stays closed.
   * plan-exempt — plans/261217-issue-14-symlinked-skill/plan.md (Phase 1, T1 and T2, issue 14 of the public repository).
   */
  const statOf = (virtual, { checkReal = true, linkedSkill = false } = {}) => {
    const r = resolve(virtual);
    if (!r) return null;
    const abs = path.join(r.mount.root, r.rel);
    try {
      const s = fs.statSync(abs);
      if (!s.isFile()) return null;
      if (checkReal) {
        const real = fs.realpathSync.native(abs);
        const inside = real === r.mount.real || real.startsWith(r.mount.real + path.sep);
        if (!inside && !(linkedSkill && isLinkedSkillDoc(r.rel, abs, real))) return null;
      }
      return s;
    } catch {
      return null;
    }
  };

  let matrixVersion = 0; // bumped whenever vectors change, so the in-memory matrix is reloaded
  let docsVersion = 0; // bumped when a reindex of this process changed the notes
  let lengths = null; // { key, byDoc: Map(row id -> { path, len }), avg }, for BM25
  let matrix = null; // { version, paths: string[], vecs: Float32Array[] }
  let background = null; // promise of the running embed loop
  let stopped = false;

  function removePath(rel) {
    deleteDoc.run(rel);
    deleteFile.run(rel);
    deleteVec.run(rel);
  }

  function reindex({ paths, full = false, known: knownSnapshot } = {}) {
    const t0 = Date.now();
    let indexed = 0, removed = 0, skipped = 0;
    db.exec('begin immediate'); // take the write lock now: upgrading a read transaction to a write fails at once when another process wrote in between
    try {
      if (full) db.exec('delete from files; delete from docs; delete from vecs;');
      const known = knownSnapshot ?? knownFiles();
      const onDisk = paths ? paths.map(normVirtual).filter(Boolean) : listFiles();
      for (const rel of onDisk) {
        const s = statOf(rel, { checkReal: false });
        if (!s) {
          if (known.has(rel)) { removePath(rel); removed++; }
          continue;
        }
        const prev = known.get(rel);
        if (prev && prev.mtime_ms === Math.trunc(s.mtimeMs) && prev.size === s.size) { skipped++; continue; }
        if (s.size > MAX_FILE_BYTES) { skipped++; continue; }
        if (!statOf(rel)) { // a symlink that leaves its vault: never indexed, and dropped if it was
          if (known.has(rel)) { removePath(rel); removed++; }
          continue;
        }
        const body = fs.readFileSync(path.join(resolve(rel).mount.root, resolve(rel).rel), 'utf8');
        deleteDoc.run(rel);
        insertDoc.run(rel, titleOf(rel, body), body);
        insertFile.run(rel, Math.trunc(s.mtimeMs), s.size, sha(embedTextOf(rel, body)), countWords(titleOf(rel, body)) + countWords(body));
        deleteVec.run(rel); // a vector computed from the old text must not answer queries about the new text
        indexed++;
      }
      if (!paths) {
        const present = new Set(onDisk);
        for (const rel of known.keys()) {
          if (!present.has(rel)) { removePath(rel); removed++; }
        }
      }
      db.exec('commit');
    } catch (e) {
      db.exec('rollback');
      throw e;
    }
    matrixVersion++;
    docsVersion++;
    if (embedder && autoEmbed && !stopped) startBackground();
    return { indexed, removed, skipped, duration_ms: Date.now() - t0 };
  }

  /** Not part of the contract: how many files the index holds. A server uses it to tell a first build from a refresh. */
  const indexedFiles = () => db.prepare('select count(*) as n from files').get().n;

  /**
   * Not part of the contract. The same result as `reindex()`, cut into slices with a turn of the event loop between them, so a
   * server can answer /health and searches while it works. This is also what the service's 60 second refresh runs: the old
   * refresh called `reindex()` itself, which held the event loop for 0.1 to 3 s every minute (measured, plans/ms-261117-probe-flake).
   *
   * Each slice works for about `sliceMs`, checked after every chunk of a few files, not a fixed number of files: unchanged files cost
   * about a millisecond for hundreds of them, changed ones about 15 ms each, and a size learned on the first kind made one slice
   * of the second kind take 1.6 s (measured). Chunk size is the most a slice can overrun its budget by.
   * The vault is listed again after the first pass (files that appeared or changed meanwhile go through the same
   * slices) and the files that are gone are dropped last, in slices of their own. The git listing runs in a child process the loop
   * does not wait on.
   * plan: plans/ms-261117-memory-service-scope/plan.md, plans/ms-261117-probe-flake/plan.md
   * routing-override: skipped — user approved direct build of plan ms-261117 (APPROVE: build ms-261117-memory-service-scope)
   * routing-override: skipped — user approved direct build of plan ms-261117-probe-flake (APPROVE: build ms-261117-probe-flake)
   */
  async function reindexInSlices({ sliceMs = SLICE_MS, removeSliceSize = 100, onSlice, now = () => performance.now() } = {}) {
    const t0 = Date.now();
    let indexed = 0, removed = 0, skipped = 0;
    const pass = async (files, countSkipped) => {
      // One read of the file table for the whole pass: reading it for every chunk cost about 1.5 ms a call, six times the work of the chunk.
      const known = knownFiles();
      for (let i = 0; i < files.length && !stopped; ) {
        const start = now();
        do {
          const chunk = files.slice(i, i + CHUNK_FILES);
          const r = reindex({ paths: chunk, known });
          indexed += r.indexed; removed += r.removed;
          if (countSkipped) skipped += r.skipped;
          i += chunk.length;
        } while (i < files.length && !stopped && now() - start < sliceMs);
        onSlice?.({ done: Math.min(i, files.length), total: files.length });
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    const first = await listFilesAsync();
    await pass(first, true);
    let files = first;
    if (!stopped) {
      files = await listFilesAsync();
      await pass(files, false);
    }
    // Files the index holds but the vault no longer lists (deleted, or newly ignored) go in slices too: dropping thousands of
    // them in one transaction held up the event loop for minutes and /health went unanswered.
    if (!stopped) {
      const present = new Set(files);
      const stale = [...knownFiles().keys()].filter((p) => !present.has(p));
      for (let i = 0; i < stale.length && !stopped; i += removeSliceSize) {
        const batch = stale.slice(i, i + removeSliceSize);
        db.exec('begin immediate');
        try {
          for (const rel of batch) removePath(rel);
          db.exec('commit');
        } catch (e) {
          db.exec('rollback');
          throw e;
        }
        matrixVersion++;
        removed += batch.length;
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
    return { indexed, removed, skipped, duration_ms: Date.now() - t0 };
  }

  // --- semantic layer ---

  /** Files whose vector for the current model is missing or was computed from older text, newest edit first. */
  function pendingVectors(limit = -1) {
    if (!embedder) return [];
    const sql = `select f.path as path from files f left join vecs v on v.path = f.path and v.model = ?
         where v.chash is null or v.chash != f.chash order by f.mtime_ms desc limit ?`;
    // A vault with `semantic: off` is searched by keywords only: it is never embedded.
    if (noVectors.length === 0) return db.prepare(sql).all(embedder.model, limit).map((r) => r.path);
    const all = db.prepare(sql).all(embedder.model, -1).map((r) => r.path).filter((p) => !noVectors.some((pre) => p.startsWith(pre)));
    return limit < 0 ? all : all.slice(0, limit);
  }

  async function embedPending({ max = Infinity } = {}) {
    if (!embedder) return { embedded: 0, remaining: 0 };
    let embedded = 0;
    while (embedded < max && !stopped) {
      const batch = pendingVectors(Math.min(EMBED_BATCH, max - embedded));
      if (batch.length === 0) break;
      const rows = batch.map((p) => db.prepare('select f.chash as chash, d.title as title, d.body as body from files f join docs d on d.path = f.path where f.path = ?').get(p)).filter(Boolean);
      if (rows.length === 0) break;
      const texts = rows.map((r) => `${r.title}\n${r.body.slice(0, embedChars)}`);
      let vecs;
      try {
        vecs = await embedder.embed(texts);
      } catch (e) {
        return { embedded, remaining: pendingVectors().length, error: String(e?.message || e) };
      }
      db.exec('begin immediate');
      try {
        const put = db.prepare('insert or replace into vecs (path, model, chash, dim, vec) values (?, ?, ?, ?, ?)');
        batch.forEach((p, i) => {
          const f = unit(vecs[i]);
          put.run(p, embedder.model, rows[i].chash, f.length, Buffer.from(f.buffer));
        });
        db.exec('commit');
      } catch (e) {
        db.exec('rollback');
        throw e;
      }
      embedded += batch.length;
      matrixVersion++;
    }
    return { embedded, remaining: pendingVectors().length };
  }

  function startBackground() {
    if (background || !embedder) return background;
    background = (async () => {
      try {
        let result;
        do {
          result = await embedPending({});
          if (result.error) break;
        } while (!stopped && pendingVectors(1).length > 0);
      } finally {
        background = null;
      }
    })();
    return background;
  }

  function loadMatrix() {
    if (matrix && matrix.version === matrixVersion) return matrix;
    const rows = db.prepare('select path, dim, vec from vecs where model = ?').all(embedder.model);
    matrix = {
      version: matrixVersion,
      paths: rows.map((r) => r.path),
      vecs: rows.map((r) => new Float32Array(r.vec.buffer.slice(r.vec.byteOffset, r.vec.byteOffset + r.dim * 4))),
    };
    return matrix;
  }

  async function semanticRanking(query, prefix) {
    if (!embedder) return [];
    const m = loadMatrix();
    if (m.paths.length === 0) return [];
    let q;
    try {
      q = unit((await embedder.embed([query]))[0]);
    } catch {
      return []; // the embedder is down: keyword results still answer
    }
    const scored = [];
    // Queries of up to 3 words use their own floor when the model has a measured one: one or two words have a lower
    // cosine against the right note than a full sentence has, so the sentence floor would hide matches by meaning.
    const isShort = query.trim().split(/\s+/).length <= SHORT_QUERY_WORDS;
    const minScore = (isShort && embedder.minScoreShort !== undefined ? embedder.minScoreShort : embedder.minScore) ?? 0;
    for (let i = 0; i < m.paths.length; i++) {
      if (prefix && !m.paths[i].startsWith(prefix)) continue;
      const v = m.vecs[i];
      if (v.length !== q.length) continue;
      let dot = 0;
      for (let j = 0; j < v.length; j++) dot += v[j] * q[j];
      if (dot >= minScore) scored.push([m.paths[i], dot]);
    }
    return scored.sort((a, b) => b[1] - a[1]).slice(0, CANDIDATES);
  }

  /** Path and word count of every note by row id of the FTS table. Reloaded after a reindex here or when another process wrote to the index (`data_version` changes only for writes of other connections). */
  function lengthTable() {
    const key = `${docsVersion}:${db.prepare('pragma data_version').get().data_version}`;
    if (lengths?.key === key) return lengths;
    const byDoc = new Map();
    let total = 0;
    for (const r of db.prepare('select d.rowid as doc, d.path as path, f.ntok as len from docs d join files f on f.path = d.path').all()) {
      byDoc.set(r.doc, { path: r.path, len: r.len });
      total += r.len;
    }
    lengths = { key, byDoc, avg: byDoc.size ? total / byDoc.size : 0 };
    return lengths;
  }

  const termTf = db.prepare("select doc, sum(case col when 'title' then ? else 1 end) as tf from docs_inst where term = ? group by doc");
  const termDf = db.prepare('select doc from docs_row where term = ?');

  function keywordRanking(query, prefix, limit) {
    const tokens = queryTokens(query);
    if (tokens.length === 0) return [];
    const { byDoc, avg } = lengthTable();
    const N = byDoc.size;
    if (N === 0) return [];
    const score = new Map();
    for (const term of new Set(tokens.flatMap((t) => t.split('_').filter(Boolean)))) { // FTS5 does not keep an underscore inside a word
      const n = Math.min(termDf.get(term)?.doc ?? 0, N); // notes that hold the word
      if (n === 0) continue;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      for (const { doc, tf } of termTf.all(TITLE_WEIGHT, term)) {
        const d = byDoc.get(doc);
        if (!d) continue;
        const norm = avg > 0 && d.len > 0 ? d.len / avg : 1; // an index written before word counts existed has none: no length correction until its notes are indexed again
        score.set(doc, (score.get(doc) ?? 0) + (idf * tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * norm)));
      }
    }
    const keep = prefix ? asciiLower(prefix) : null;
    const picked = [];
    for (const [doc, s] of [...score.entries()].sort((a, b) => b[1] - a[1] || (byDoc.get(a[0]).path < byDoc.get(b[0]).path ? -1 : 1))) {
      const p = byDoc.get(doc).path;
      if (keep && !asciiLower(p).startsWith(keep)) continue;
      picked.push({ doc, path: p, score: s });
      if (picked.length === limit) break;
    }
    if (picked.length === 0) return [];
    const match = tokens.map((t) => `"${t.replaceAll('"', '')}"`).join(' OR ');
    const snippets = new Map(
      db
        .prepare(`select rowid as doc, snippet(docs, 2, '', '', ' … ', 48) as sn from docs where docs match ? and rowid in (${picked.map(() => '?').join(',')})`)
        .all(match, ...picked.map((p) => p.doc))
        .map((r) => [r.doc, String(r.sn).slice(0, 400)]),
    );
    return picked.map((p) => ({ path: p.path, score: p.score, snippet: snippets.get(p.doc) ?? '' }));
  }

  function snippetFor(rel) {
    const row = db.prepare('select substr(body, 1, 300) as sn from docs where path = ?').get(rel);
    return row ? String(row.sn) : '';
  }

  async function search(query, { limit = 10, filter = {} } = {}) {
    const max = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 10;
    if (typeof query !== 'string' || query.trim() === '' || max === 0) return [];
    const prefix = typeof filter.path_prefix === 'string' && filter.path_prefix ? filter.path_prefix : null;
    const keyword = keywordRanking(query, prefix, embedder ? CANDIDATES : max * 3);
    let ranked = keyword.map((r) => [r.path, r.score]);
    // Vectors are asked for unless the person chose keyword mode. In hybrid mode an identifier lookup is answered by the words themselves
    // (route.mjs has the measurements); in semantic mode the person's choice is honoured. An embedder that is down or a query with no
    // vector above the floor leaves the keyword answer in place, never an error.
    if (embedder && mode !== 'keyword' && (mode === 'semantic' || !isIdentifierLookup(query))) {
      const semantic = await semanticRanking(query, prefix);
      if (semantic.length > 0) ranked = RANKERS[mode]({ keyword, semantic });
    }
    const snippets = new Map(keyword.map((r) => [r.path, r.snippet]));
    const out = [];
    for (const [p, score] of ranked) {
      if (!statOf(p)) continue; // a file deleted since the last reindex is never returned
      out.push({ path: p, score, snippet: snippets.get(p) ?? snippetFor(p).slice(0, 400) });
      if (out.length === max) break;
    }
    return out;
  }

  function get(virtual) {
    const r = resolve(virtual);
    if (!r) return null;
    const shown = vpath(r.mount, r.rel);
    const s = statOf(shown, { linkedSkill: true });
    if (!s) return null;
    return { path: shown, content: fs.readFileSync(path.join(r.mount.root, r.rel), 'utf8'), mtime: s.mtime.toISOString() };
  }

  function capabilities() {
    const known = knownFiles();
    let pending = 0;
    const present = new Set();
    for (const rel of listFiles()) {
      present.add(rel);
      const s = statOf(rel);
      const prev = known.get(rel);
      if (s && s.size <= MAX_FILE_BYTES && (!prev || prev.mtime_ms !== Math.trunc(s.mtimeMs) || prev.size !== s.size)) pending++;
    }
    for (const rel of known.keys()) if (!present.has(rel)) pending++;
    const out = {
      contract_version: CONTRACT_VERSION,
      backend: 'mg-tier0',
      backend_version: '0.2.0',
      capabilities: ['capture', 'kg', ...(embedder ? ['semantic'] : [])],
      index_staleness: { pending_files: pending },
    };
    if (embedder) {
      out.embedding = { model: embedder.model, multilingual: Boolean(embedder.multilingual) };
      out.index_staleness.pending_vectors = pendingVectors().length;
    }
    return out;
  }

  async function close() {
    stopped = true;
    try { await background; } catch { /* the loop already reports its own errors */ }
    db.close();
  }

  /** Not part of the contract: resolves when the background embed loop has drained. For tests and tools. */
  const settle = async () => { while (background) await background; };

  // Capture and knowledge graph live in markdown inside the vault (capture-kg.mjs), so they need no state of their own.
  // Refusals by the write gate (secrets, paths) are appended here: the same log the policy engine uses (POLICY_AUDIT_LOG overrides it).
  const writer = mountList.find((m) => m.writable);
  const withPath = (r) => (r && typeof r.path === 'string' ? { ...r, path: vpath(writer, r.path) } : r);
  const addressed = (r) => (r && typeof r.then === 'function' ? r.then(withPath) : withPath(r));
  const auditFile = process.env.POLICY_AUDIT_LOG || (writer ? path.join(writer.root, 'logs', 'policy-audit.jsonl') : undefined);
  const reindexVault = (paths) => reindex({ paths: paths.map((p) => vpath(writer, p)) });
  const ck = writer ? createCaptureKg({ root: writer.root, reindexPaths: reindexVault, auditFile }) : null;
  // plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C6): knowledge notes and lessons are written and read in the same vault as captures.
  const nt = writer ? createNotes({ root: writer.root, reindexPaths: reindexVault, auditFile }) : null;
  // A path the agent got from a search carries the vault name when several vaults are mounted; the notes functions want it relative to the vault.
  const unaddress = (a) => (a && typeof a.path === 'string' && writer.name && a.path.startsWith(`${writer.name}/`) ? { ...a, path: a.path.slice(writer.name.length + 1) } : a);
  const noWriter = () => { throw new Error('no writable vault: give one vault mode: read-write to allow captures and facts'); };
  const writes = ck
    ? {
        capture: (...a) => addressed(ck.capture(...a)), kg_add: (...a) => addressed(ck.kgAdd(...a)), kg_query: ck.kgQuery, kg_list: ck.kgList, kg_invalidate: ck.kgInvalidate,
        knowledge_create: (a) => addressed(nt.knowledgeCreate(a)), knowledge_verify: (a) => addressed(nt.knowledgeVerify(unaddress(a))), knowledge_stale: (a) => nt.knowledgeStale(a), learned_add: (a) => addressed(nt.learnedAdd(a)),
      }
    : { capture: noWriter, kg_add: noWriter, kg_query: (q) => ({ entity: q?.entity, as_of: q?.as_of ?? null, facts: [], count: 0 }), kg_list: () => ({ facts: [], count: 0 }), kg_invalidate: noWriter, knowledge_create: noWriter, knowledge_verify: noWriter, knowledge_stale: noWriter, learned_add: noWriter };

  return {
    search, get, reindex, reindexInSlices, indexedFiles, capabilities, close, embedPending, settle,
    ...writes,
  };
}
