// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 2, rot control). living-docs-exempt — module of scripts/memory-core, see docs/features/memory/memory-core/feature.md and docs/memory-contract.md.
//
// A store that only grows fills with notes that repeat each other or are no longer true (measured: plans/261212-engine-oss-launch/reports/rot-baseline.md,
// 394 live notes for 100 facts). Replaced notes and old one-off notes go to a hidden folder instead of staying in the way:
//   .mg-archive/<the same path>   the note, byte for byte; search, listing, hygiene, review and consolidation do not see it
//   .mg-archive/journal.jsonl     one line per move: when, from, to, why, the note that replaced it, and the batch it belonged to
// Nothing is deleted. A moved note is never edited, so putting it back gives the same bytes. `restoreArchived` refuses to write over a file that exists.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { linksOf, loadRules, readNotes, walk } from './hygiene.mjs';

export const ARCHIVE_DIR = '.mg-archive';
export const DEFAULT_PRUNE_DAYS = 90;
const JOURNAL = `${ARCHIVE_DIR}/journal.jsonl`;
const DAY_MS = 86_400_000;

const posix = (p) => String(p).split(path.sep).join('/');

function inside(root, rel) {
  const base = path.resolve(root);
  const abs = path.resolve(base, rel);
  if (abs !== base && !abs.startsWith(base + path.sep)) throw new Error(`not a path inside the vault: ${rel}`);
  return abs;
}

function checkRel(rel) {
  const r = posix(rel).replace(/^\/+/, '');
  if (!r || r.split('/').some((seg) => seg === '' || seg === '..')) throw new Error(`not a note path: ${rel}`);
  if (r === ARCHIVE_DIR || r.startsWith(`${ARCHIVE_DIR}/`)) throw new Error('this note is already in the archive');
  return r;
}

function journalLines(root) {
  const file = path.join(root, JOURNAL);
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* a damaged line must not hide the others */ }
  }
  return out;
}

function journal(root, entry) {
  const file = path.join(root, JOURNAL);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
}

function move(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.copyFileSync(from, to);
    fs.unlinkSync(from);
  }
}

/** Moves one note of the vault into the archive. `rel` is the path inside the vault. Returns where it went. */
export function archiveNote(root, rel, { reason = '', replacedBy = null, batch = null, now = Date.now() } = {}) {
  const from = checkRel(rel);
  const absFrom = inside(root, from);
  if (!fs.existsSync(absFrom) || !fs.statSync(absFrom).isFile()) throw new Error(`no such note: ${from}`);
  let to = `${ARCHIVE_DIR}/${from}`;
  for (let n = 2; fs.existsSync(path.join(root, to)); n += 1) to = `${ARCHIVE_DIR}/${from.replace(/(\.md)?$/, `-${n}$1`)}`;
  move(absFrom, inside(root, to));
  journal(root, { at: new Date(now).toISOString(), action: 'archive', from, to, reason, replacedBy, batch });
  return { from, to, batch };
}

/** What is in the archive now: the notes moved in and not yet put back, oldest first. */
export function listArchived(root) {
  const live = new Map();
  for (const e of journalLines(root)) {
    if (e.action === 'archive') live.set(e.to, e);
    else if (e.action === 'restore') live.delete(e.to);
  }
  return [...live.values()].filter((e) => fs.existsSync(path.join(root, e.to))).sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

/**
 * Puts archived notes back where they came from: one (`path`, as listed) or a whole `batch`. Without `apply` it only says what it would do.
 * A note whose old place is taken is refused, never overwritten.
 */
export function restoreArchived(root, { path: p, batch, apply = false, now = Date.now() } = {}) {
  if (!p && !batch) throw new Error('say which note (a path from the archive list) or which --batch to restore');
  const entries = listArchived(root).filter((e) => (p ? e.to === posix(p) || e.from === posix(p) : e.batch === batch));
  const out = { applied: Boolean(apply), restored: [], refused: [] };
  if (!entries.length) out.refused.push({ path: p ?? batch, reason: 'nothing in the archive matches' });
  for (const e of entries) {
    if (fs.existsSync(path.join(root, e.from))) {
      out.refused.push({ path: e.to, reason: `a file already exists at ${e.from}` });
      continue;
    }
    if (apply) {
      move(inside(root, e.to), inside(root, e.from));
      journal(root, { at: new Date(now).toISOString(), action: 'restore', from: e.from, to: e.to, batch: e.batch ?? null });
    }
    out.restored.push({ from: e.from, to: e.to });
  }
  return out;
}

const frontmatterOf = (md) => /^---\n([\s\S]*?)\n---/.exec(md)?.[1] ?? '';
const kindOf = (md) => /^kind:\s*(\S+)\s*$/m.exec(frontmatterOf(md))?.[1] ?? 'note';

/**
 * The one-off notes worth a look: captures of kind note (no kind in the header means note) not modified for `days` days and not linked from another note.
 * Facts, decisions, lessons and every note outside captures/ are never offered. Oldest first.
 */
export function pruneCandidates(root, { days = DEFAULT_PRUNE_DAYS, now = Date.now() } = {}) {
  root = fs.realpathSync(root);
  const dir = path.join(root, 'captures');
  if (!fs.existsSync(dir)) return [];
  const old = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.md') || name.startsWith('.')) continue;
    const abs = path.join(dir, name);
    const st = fs.statSync(abs);
    if (!st.isFile()) continue;
    const ageDays = Math.floor((now - st.mtimeMs) / DAY_MS);
    if (ageDays < days) continue;
    if (kindOf(fs.readFileSync(abs, 'utf8')) !== 'note') continue;
    old.push({ path: `captures/${name}`, ageDays });
  }
  if (!old.length) return [];
  // Only now read the whole vault, to see which of them another note links to.
  const rules = loadRules(root);
  const files = walk(root, rules.ignore);
  const { bodies } = readNotes(files);
  const linked = new Set();
  for (const l of linksOf(files.filter((f) => bodies[f.rel] !== undefined), root, bodies)) if (l.target && l.target !== l.path) linked.add(l.target);
  return old.filter((c) => !linked.has(c.path)).sort((a, b) => b.ageDays - a.ageDays || (a.path < b.path ? -1 : 1));
}

/** The list, and with `apply` the move: all candidates go into the archive as one batch so that one command puts them back. */
export function prune(root, { days = DEFAULT_PRUNE_DAYS, apply = false, now = Date.now() } = {}) {
  const candidates = pruneCandidates(root, { days, now });
  const out = { days, candidates, applied: Boolean(apply), archived: 0, batch: null };
  if (!apply || !candidates.length) return out;
  out.batch = `prune-${new Date(now).toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${crypto.randomBytes(2).toString('hex')}`;
  for (const c of candidates) {
    archiveNote(root, c.path, { reason: `one-off note not modified for ${days} days`, batch: out.batch, now });
    out.archived += 1;
  }
  return out;
}

export function pruneLines(r) {
  if (!r.candidates.length) return [`no one-off note is older than ${r.days} days (or the ones that are, another note links to)`];
  const head = r.applied
    ? `archived ${r.archived} one-off note(s) older than ${r.days} days as batch ${r.batch}; mg memory archive restore --batch ${r.batch} --apply puts them back`
    : `${r.candidates.length} one-off note(s) not modified for ${r.days} days that no other note links to (nothing is changed until you add --apply)`;
  return [head, ...r.candidates.map((c) => `  ${c.path}  (${c.ageDays} days)`)];
}

export function archiveLines(entries) {
  if (!entries.length) return ['the archive is empty'];
  return [`${entries.length} note(s) in ${ARCHIVE_DIR}/ (mg memory archive restore <path> --apply puts one back):`, ...entries.map((e) => `  ${e.to}  from ${e.from}  ${e.reason}${e.replacedBy ? `, replaced by ${e.replacedBy}` : ''}${e.batch ? `  [${e.batch}]` : ''}`)];
}

export function restoreLines(r) {
  const lines = r.restored.map((x) => `  ${r.applied ? 'restored' : 'would restore'} ${x.to} -> ${x.from}`);
  for (const x of r.refused) lines.push(`  refused ${x.path}: ${x.reason}`);
  if (!r.applied && r.restored.length) lines.push('nothing was moved; add --apply to do it');
  return lines.length ? lines : ['nothing to restore'];
}
