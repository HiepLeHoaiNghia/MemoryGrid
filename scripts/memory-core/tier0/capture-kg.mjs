// plan: plans/261116-memory-core-followup/plan.md (Phase 2, approved: APPROVE: build 261116-memory-core-followup)
//
// Capture and knowledge graph stored as markdown (docs/memory-contract.md, capabilities `capture` and `kg`).
// Everything lives in ordinary notes inside the vault, so deleting the search index loses nothing:
//   captures/<date>-<id>.md   one note per captured text, with a small frontmatter block
//   kg/<subject>-<hash>.md    one note per subject, a table of facts with optional valid_from / valid_to dates
// The backend re-indexes the touched file right after a write, so a new capture or fact is searchable at once.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { checkWrite, SERVER_WRITE_DIRS } from '../../policy-checks/lib/write-policy.mjs';
import { archiveNote } from '../archive.mjs';

export const MAX_CAPTURE_CHARS = 100_000;
const MAX_FIELD = 200;
export const NOTE_KINDS = ['note', 'decision', 'fact'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KEY_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const TABLE_HEADER = '| predicate | object | valid_from | valid_to |\n|---|---|---|---|\n';

export function isDate(s) {
  if (typeof s !== 'string' || !DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const norm = (s) => String(s).normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const slug = (s) => norm(s).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'x';
const hash = (s, n = 8) => crypto.createHash('sha1').update(s).digest('hex').slice(0, n);
const today = () => new Date().toISOString().slice(0, 10);
const dayBefore = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

function field(name, value) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${name} must be a non-empty string`);
  if (/[\r\n]/.test(value)) throw new Error(`${name} must be a single line`);
  if (value.length > MAX_FIELD) throw new Error(`${name} is longer than ${MAX_FIELD} characters`);
  return value.trim();
}
const optionalDate = (name, value) => {
  if (value === undefined || value === null || value === '') return null;
  if (!isDate(value)) throw new Error(`${name} must be a date written YYYY-MM-DD`);
  return value;
};
const cell = (v) => String(v ?? '').replaceAll('|', '\\|');
const splitRow = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|'));

/** Write a file in one step so a reader never sees a half-written note. */
function writeAtomic(abs, body) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, body, { flag: 'wx' });
  fs.renameSync(tmp, abs);
}

// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, A1): measured 2026-12-01, three processes adding 25 facts each to one subject kept 35 of 75,
// because each one read the subject file, added its row and wrote the whole file back. An agent host starts one server per session, so this happens. The lock is a
// directory made next to the file (mkdir is atomic on every platform); a lock older than LOCK_STALE_MS belongs to a process that died and is taken over.
const LOCK_WAIT_MS = 10_000;
const LOCK_STALE_MS = 30_000;
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export function withFileLock(abs, fn) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const lock = `${abs}.lock`;
  const started = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(lock);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) fs.rmSync(lock, { recursive: true, force: true });
      } catch { /* the holder released it between the two calls: try again */ }
      if (Date.now() - started > LOCK_WAIT_MS) throw new Error(`another process is writing ${path.basename(abs)}; try again in a moment`);
      sleepMs(5 + Math.floor(Math.random() * 15));
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(lock, { recursive: true, force: true });
  }
}

/**
 * @param {{root: string, reindexPaths: (paths: string[]) => unknown}} deps  `root` is the vault root (absolute).
 */
export function createCaptureKg({ root, reindexPaths, auditFile }) {
  const inside = (rel) => {
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(path.resolve(root, rel.split('/')[0]) + path.sep)) throw new Error('refusing to write outside the vault folder');
    return abs;
  };

  // plan: plans/ms-261117-gov-write-gate/plan.md (Phase 4). Every write goes through the shared write gate first (fail-closed, no
  // escape): a secret, an unreadable content or a path outside captures/ and kg/ is refused and nothing is written.
  const gate = (rel, content) => {
    const v = checkWrite({ root, path: rel, content, allowedDirs: SERVER_WRITE_DIRS, source: 'server', auditFile });
    if (!v.allow) throw new Error(`write refused (${v.rule}): ${v.reason}`);
  };

  // The captures that carry this key and are still live: the header of a note is read, not its whole text.
  function liveKeyed(key) {
    const dir = path.join(root, 'captures');
    if (!fs.existsSync(dir)) return [];
    const out = [];
    for (const name of fs.readdirSync(dir).sort()) {
      if (!name.endsWith('.md') || name.startsWith('.')) continue;
      const fd = fs.openSync(path.join(dir, name), 'r');
      let head = '';
      try {
        const buf = Buffer.alloc(2048);
        head = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0));
      } finally {
        fs.closeSync(fd);
      }
      const fm = /^---\n([\s\S]*?)\n---/.exec(head)?.[1] ?? '';
      if (fm.split('\n').includes(`key: ${key}`)) out.push(`captures/${name}`);
    }
    return out;
  }

  // plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 2): an optional `key` names what a capture is about. A later capture with the same key replaces the earlier one: the earlier
  // note goes to the archive (never deleted), the new one records `supersedes`. A word-overlap rule was measured and rejected (rot-baseline.md): the identity has to be given, not guessed.
  function capture(text, { source = '', at, title, kind, key } = {}) {
    if (typeof text !== 'string' || text.trim() === '') throw new Error('capture text must be a non-empty string');
    if (text.length > MAX_CAPTURE_CHARS) throw new Error(`capture text is longer than ${MAX_CAPTURE_CHARS} characters`);
    const when = at === undefined ? new Date() : new Date(at);
    if (Number.isNaN(when.getTime())) throw new Error('at must be a valid date-time');
    if (key !== undefined && key !== null && (typeof key !== 'string' || !KEY_RE.test(key))) throw new Error('key must be lower case letters, digits, dot, dash or underscore, 1 to 80 characters, starting with a letter or digit');
    // The source label is stored inside the note only; it never reaches a file name.
    const label = String(source).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_FIELD);
    // plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C3): a capture may have a title. It is the file name (a readable word list in front of the id)
    // and the first line of the note, so a person scanning captures/ sees what each one is. Measured 2026-12-01: every capture was a date and a hash.
    // plan-exempt — plans/ms-261201-engine-public-ready/plan.md (C6, 2026-12-03): the kind of a note (decision, fact or note) goes into its header; a plain note keeps the header it always had.
    if (kind !== undefined && !NOTE_KINDS.includes(kind)) throw new Error(`kind must be one of ${NOTE_KINDS.join(', ')}`);
    const noteKind = kind ?? 'note';
    const heading = title === undefined || title === null || title === '' ? null : field('title', title);
    const iso = when.toISOString();
    const id = hash(`${iso}\n${crypto.randomUUID()}\n${text}`, 12);
    const rel = heading ? `captures/${iso.slice(0, 10)}-${slug(heading).slice(0, 40).replace(/-+$/, '')}-${id}.md` : `captures/${iso.slice(0, 10)}-${id}.md`;
    gate(rel, `${label}\n${heading ?? ''}\n${text}`);
    const keyed = key ? liveKeyed(key) : [];
    const frontmatter = `---\nid: ${id}\ncaptured_at: ${iso}\nsource: ${JSON.stringify(label)}${heading ? `\ntitle: ${JSON.stringify(heading)}` : ''}${noteKind === 'note' ? '' : `\nkind: ${noteKind}`}${key ? `\nkey: ${key}` : ''}${keyed.length ? `\nsupersedes: ${keyed.join(', ')}` : ''}\n---\n\n`;
    writeAtomic(inside(rel), `${frontmatter}${heading ? `# ${heading}\n\n` : ''}${text}${text.endsWith('\n') ? '' : '\n'}`);
    reindexPaths([rel]);
    // The new note is written first, so a failure in the middle leaves two notes, never none.
    for (const old of keyed) archiveNote(root, old, { reason: 'replaced by a capture with the same key', replacedBy: rel });
    if (keyed.length) reindexPaths(keyed);
    return { id, path: rel, ...(keyed.length ? { replaced: keyed } : {}) };
  }

  const kgFile = (subject) => `kg/${slug(subject)}-${hash(norm(subject))}.md`;

  function readSubjectFile(rel) {
    const abs = path.resolve(root, rel);
    if (!fs.existsSync(abs)) return null;
    const lines = fs.readFileSync(abs, 'utf8').split('\n');
    const subject = (lines.find((l) => l.startsWith('# ')) || '').slice(2).trim();
    const facts = [];
    for (const line of lines) {
      if (!line.startsWith('|') || /^\|\s*predicate\s*\|/i.test(line) || /^\|[-\s|:]+\|$/.test(line)) continue;
      const [predicate, object, from, to] = splitRow(line);
      if (predicate && object) facts.push({ subject, predicate, object, valid_from: from || null, valid_to: to || null });
    }
    return { subject, facts };
  }

  const render = (subject, facts) => `# ${subject}\n\n${TABLE_HEADER}${facts.map((f) => `| ${cell(f.predicate)} | ${cell(f.object)} | ${f.valid_from ?? ''} | ${f.valid_to ?? ''} |\n`).join('')}`;

  // plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 2): measured on 0.30.1, an agent that only adds left 50 changed facts with two current values and repeated 183 facts. Adding a fact now ends
  // the value that was current for the same subject and predicate (the day before the new one starts), keeps it as history, and does nothing when the fact is already current. `multi: true` says the
  // predicate holds several values at once. A fact with an end date is history and ends nothing.
  function kgAdd({ subject, predicate, object, valid_from, valid_to, multi } = {}) {
    const s = field('subject', subject), p = field('predicate', predicate), o = field('object', object);
    let from = optionalDate('valid_from', valid_from), to = optionalDate('valid_to', valid_to);
    if (from && to && from > to) throw new Error('valid_from is after valid_to');
    const rel = kgFile(s);
    const ended = [];
    let already = null;
    withFileLock(inside(rel), () => {
      const existing = readSubjectFile(rel);
      const facts = existing ? existing.facts : [];
      const same = facts.find((f) => norm(f.predicate) === norm(p) && norm(f.object) === norm(o) && f.valid_from === from && f.valid_to === to);
      if (same) return;
      if (to === null) {
        const current = facts.filter((f) => norm(f.predicate) === norm(p) && f.valid_to === null);
        already = current.find((f) => norm(f.object) === norm(o)) ?? null;
        if (already) return;
        if (current.length && multi !== true) {
          const start = from ?? today();
          const later = current.filter((f) => f.valid_from && f.valid_from > start);
          for (const f of current.filter((x) => !later.includes(x))) {
            let end = dayBefore(start);
            if (f.valid_from && end < f.valid_from) end = f.valid_from;
            f.valid_to = end;
            ended.push({ predicate: f.predicate, object: f.object, valid_to: end });
          }
          if (later.length) to = dayBefore(later.map((f) => f.valid_from).sort()[0]);
          else if (from === null) from = start;
        }
      }
      facts.push({ subject: s, predicate: p, object: o, valid_from: from, valid_to: to });
      gate(rel, `${s}\n${p}\n${o}\n${from ?? ''}\n${to ?? ''}`);
      writeAtomic(inside(rel), render(existing?.subject || s, facts));
      reindexPaths([rel]);
    });
    if (already) return { id: hash(`${norm(s)}|${norm(p)}|${norm(already.object)}|${already.valid_from}|${already.valid_to}`, 12), path: rel, unchanged: true };
    return { id: hash(`${norm(s)}|${norm(p)}|${norm(o)}|${from}|${to}`, 12), path: rel, ...(ended.length ? { ended } : {}) };
  }

  function allFacts() {
    const dir = path.join(root, 'kg');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((n) => n.endsWith('.md')).flatMap((n) => readSubjectFile(`kg/${n}`)?.facts ?? []);
  }

  /** Every fact of the vault, ended or not, as the by-hand `mg memory kg list` and the desktop app show them. Not an MCP tool: the 11 tools of contract v1 are unchanged. */
  function kgList() {
    const facts = allFacts()
      .map((f) => ({ id: hash(`${norm(f.subject)}|${norm(f.predicate)}|${norm(f.object)}|${f.valid_from}|${f.valid_to}`, 12), ...f, current: f.valid_to === null }))
      .sort((a, b) => `${norm(a.subject)}|${norm(a.predicate)}`.localeCompare(`${norm(b.subject)}|${norm(b.predicate)}`) || String(b.valid_from ?? '').localeCompare(String(a.valid_from ?? '')));
    return { facts, count: facts.length };
  }

  function kgQuery({ entity, as_of } = {}) {
    const e = norm(field('entity', entity));
    const when = optionalDate('as_of', as_of);
    const facts = [];
    for (const f of allFacts()) {
      const out = norm(f.subject) === e, inc = norm(f.object) === e;
      if (!out && !inc) continue;
      if (when && !((f.valid_from === null || f.valid_from <= when) && (f.valid_to === null || when <= f.valid_to))) continue;
      facts.push({ ...f, current: f.valid_to === null, direction: out ? 'outgoing' : 'incoming' });
    }
    return { entity, as_of: when, facts, count: facts.length };
  }

  function kgInvalidate({ subject, predicate, object, ended } = {}) {
    const s = field('subject', subject), p = field('predicate', predicate), o = field('object', object);
    const end = optionalDate('ended', ended) ?? today();
    const rel = kgFile(s);
    let updated = 0;
    withFileLock(inside(rel), () => {
      const existing = readSubjectFile(rel);
      if (!existing) return;
      for (const f of existing.facts) {
        if (norm(f.predicate) === norm(p) && norm(f.object) === norm(o) && f.valid_to === null) {
          if (f.valid_from && f.valid_from > end) throw new Error('ended is before valid_from');
          f.valid_to = end;
          updated++;
        }
      }
      if (updated) {
        gate(rel, `${s}\n${p}\n${o}\n${end}`);
        writeAtomic(inside(rel), render(existing.subject || s, existing.facts));
        reindexPaths([rel]);
      }
    });
    return { updated };
  }

  return { capture, kgAdd, kgQuery, kgInvalidate, kgList };
}
