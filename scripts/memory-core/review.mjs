// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18, threshold T26); living-docs-exempt — see the plan
// `mg memory review`: which old notes are worth a look first, and a way to say "I looked, it still holds" that can be taken back.
//   list    the notes not modified for N days, those that other notes still link to first (an old note nobody links to costs nothing when it is wrong), then the oldest.
//   renew   sets the modification date of the named notes to now. Only the date changes, never a byte of text. The old dates are kept in a file OUTSIDE the vault, so
//           `undo` can put them back; a note that was edited after the renew is not touched by the undo, and is named.
// The engine's "stale" is the file's modification date (hygiene.mjs), so renewing is the same thing as reading the note and finding it still true: no frontmatter, no folder name.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { linksOf, loadRules, readNotes, walk } from './hygiene.mjs';

const DAY_MS = 86_400_000;
export const DEFAULT_DAYS = 180;
export const DEFAULT_TOP = 20;
const SAME_MS = 1; // a restored date is "the same" within one millisecond (file systems keep fractions differently)

/** Where the undo records of renewals live: next to the other state of the engine, never inside the vault. */
export function undoDir(env = process.env, home = os.homedir()) {
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'memorygrid', 'review-undo');
}

const vaultKey = (root) => crypto.createHash('sha1').update(root).digest('hex').slice(0, 10);

/** The old notes worth a look, best first. `now` is a test seam. */
export function review(root, { days = DEFAULT_DAYS, top = DEFAULT_TOP, now = Date.now() } = {}) {
  root = fs.realpathSync(root);
  const rules = loadRules(root);
  const files = walk(root, rules.ignore);
  const { bodies, unread } = readNotes(files);
  const read = files.filter((f) => bodies[f.rel] !== undefined);
  const from = {};
  for (const l of linksOf(read, root, bodies)) {
    if (l.target && l.target !== l.path) (from[l.target] ??= new Set()).add(l.path);
  }
  const old = [];
  for (const f of read) {
    const st = fs.statSync(f.abs);
    const age = Math.floor((now - st.mtimeMs) / DAY_MS);
    if (age < days) continue;
    const sources = [...(from[f.rel] ?? [])].sort();
    old.push({ path: f.rel, age_days: age, modified: st.mtime.toISOString().slice(0, 10), linked_from: sources.length, sources: sources.slice(0, 3) });
  }
  old.sort((a, b) => b.linked_from - a.linked_from || b.age_days - a.age_days || a.path.localeCompare(b.path));
  return { days, scanned: files.length, old_notes: old.length, shown: Math.min(top, old.length), unread, notes: old.slice(0, top) };
}

/** The lines `mg memory review` prints. */
export function reviewLines(r) {
  const head = r.old_notes === 0
    ? `no note of ${r.scanned} was left alone for ${r.days} days or more`
    : `${r.old_notes} of ${r.scanned} note(s) not modified for ${r.days} days or more; the ${r.shown} to look at first (linked ones first, then the oldest):`;
  return [head, ...r.notes.map((n) => `  ${n.path}  (${n.age_days} days, last modified ${n.modified}; ${n.linked_from ? `linked from ${n.linked_from} note(s): ${n.sources.join(', ')}` : 'no note links to it'})`), ...r.unread.map((u) => `  not read  ${u.path}  (${u.reason})`)];
}

/** A note path given by the person: vault-relative, no `..`, an existing .md file that is not a link; or a reason. */
function checkPath(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || rel.includes('\\') || path.isAbsolute(rel)) return { reason: 'not a path inside the vault' };
  if (rel.split('/').some((p) => p === '' || p.startsWith('.'))) return { reason: 'not a path inside the vault (no "..", no hidden folder)' };
  const abs = path.join(root, rel);
  let st;
  try {
    st = fs.lstatSync(abs);
  } catch {
    return { reason: 'there is no such note' };
  }
  if (st.isSymbolicLink()) return { reason: 'a link is not renewed' };
  if (!st.isFile() || !rel.toLowerCase().endsWith('.md')) return { reason: 'not a markdown note' };
  const real = fs.realpathSync(abs);
  if (!real.startsWith(root + path.sep)) return { reason: 'outside the vault' };
  return { abs, st };
}

/**
 * Renew the named notes. A preview unless `apply`. Returns what was (or would be) done and what was refused.
 * `stateDir` holds the undo record; `now` is a test seam.
 */
export function renew(root, paths, { apply = false, stateDir = undoDir(), now = Date.now() } = {}) {
  root = fs.realpathSync(root);
  if (!Array.isArray(paths) || paths.length === 0) throw new Error('name the notes to renew, for example: mg memory review --renew notes/a.md notes/b.md');
  const entries = [];
  const refused = [];
  for (const rel of [...new Set(paths)]) {
    const c = checkPath(root, rel);
    if (c.reason) refused.push({ path: rel, reason: c.reason });
    else entries.push({ path: rel, abs: c.abs, before: c.st.mtimeMs, after: now, size: c.st.size });
  }
  const plan = entries.map(({ path: p, before, after }) => ({ path: p, from: new Date(before).toISOString().slice(0, 10), to: new Date(after).toISOString().slice(0, 10) }));
  if (!apply || entries.length === 0) return { apply: false, renewed: plan.length, notes: plan, refused, undo_file: null };
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const file = path.join(stateDir, `${vaultKey(root)}-${new Date(now).toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, `${JSON.stringify({ vault: root, at: new Date(now).toISOString(), entries: entries.map(({ path: p, before, after, size }) => ({ path: p, before, after, size })) }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  for (const e of entries) {
    const st = fs.statSync(e.abs);
    fs.utimesSync(e.abs, st.atime, e.after / 1000);
  }
  return { apply: true, renewed: entries.length, notes: plan, refused, undo_file: file };
}

/** The latest undo record of this vault that has not been undone, or null. */
function latestRecord(root, stateDir) {
  if (!fs.existsSync(stateDir)) return null;
  const mine = fs.readdirSync(stateDir).filter((f) => f.startsWith(`${vaultKey(root)}-`) && f.endsWith('.json')).sort();
  return mine.length ? path.join(stateDir, mine[mine.length - 1]) : null;
}

/** Put back the dates of the last renewal of this vault. A preview unless `apply`. A note edited after the renewal is left as it is and named. */
export function undo(root, { apply = false, stateDir = undoDir() } = {}) {
  root = fs.realpathSync(root);
  const file = latestRecord(root, stateDir);
  if (!file) return { apply, restored: 0, notes: [], changed_since: [], undo_file: null, nothing: 'there is no renewal of this vault to undo' };
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  const notes = [];
  const changed = [];
  for (const e of record.entries) {
    const c = checkPath(root, e.path);
    if (c.reason) { changed.push({ path: e.path, reason: c.reason }); continue; }
    if (Math.abs(c.st.mtimeMs - e.after) > SAME_MS || c.st.size !== e.size) { changed.push({ path: e.path, reason: 'edited since the renewal' }); continue; }
    notes.push({ path: e.path, restore_to: new Date(e.before).toISOString().slice(0, 10) });
    if (apply) fs.utimesSync(c.abs, c.st.atime, e.before / 1000);
  }
  if (apply) fs.rmSync(file);
  return { apply, restored: notes.length, notes, changed_since: changed, undo_file: file };
}

/** The lines `mg memory review --renew/--undo` print. */
export function actionLines(r, what) {
  const head = r.nothing ?? (r.apply
    ? `${what === 'undo' ? r.restored : r.renewed} note(s) ${what === 'undo' ? 'put back' : 'renewed'}${r.undo_file && what !== 'undo' ? `; to take it back: mg memory review --undo --apply (record: ${r.undo_file})` : ''}`
    : `preview: ${what === 'undo' ? r.restored : r.renewed} note(s) would be ${what === 'undo' ? 'put back' : 'renewed'}; nothing was changed, add --apply to do it`);
  return [
    head,
    ...r.notes.map((n) => `  ${n.path}  ${n.from ? `${n.from} -> ${n.to}` : `-> ${n.restore_to}`}`),
    ...(r.refused ?? []).map((n) => `  refused  ${n.path}: ${n.reason}`),
    ...(r.changed_since ?? []).map((n) => `  left as it is  ${n.path}: ${n.reason}`),
  ];
}
