// plan-exempt — plans/261208-progress-log/plan.md (Phase 1, thresholds T160 to T163). living-docs-exempt — module of scripts/memory-core, documented in docs/features/memory/memory-core/feature.md.
//
// The progress log: one line per update of a long-running project, in `progress/<project>.md` of a vault. The file only ever grows at the end (a write never rewrites an earlier line), so
// writing a line needs no worktree, no pull request and no git at all. The lines are plain markdown that a person reads in any editor:
//
//   - 2026-12-08 14:03 | in-progress | built level 3 | fps=58
//
// Date and time are the local time of the machine, a status is one of STATUSES, the text is one line (a `|` is written `\|`), the optional last field holds up to 5 `name=value` numbers.
// Reading gives the last line, how many days ago it was, and whether the project is stale (no line for more than `staleDays`). `sync` commits only `progress/` of a git vault, at most once an hour.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { checkWrite } from '../policy-checks/lib/write-policy.mjs';
import { readVaultConfig } from './vault-config.mjs';
import { lookVaultRoot } from './vaults.mjs';

export const STATUSES = ['planned', 'in-progress', 'blocked', 'done', 'note'];
export const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const MAX_TEXT = 300;
export const MAX_METRICS = 5;
export const DEFAULT_STALE_DAYS = 7;
export const BRIEF_CAP = 1500;
export const SYNC_EVERY_MS = 60 * 60 * 1000;
const METRIC_RE = /^[a-z][a-z0-9_]{0,31}=[A-Za-z0-9._%+-]{1,32}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const LINE_RE = new RegExp(`^- (\\d{4}-\\d{2}-\\d{2}) (\\d{2}:\\d{2}) \\| (${STATUSES.join('|')}) \\| ((?:[^|\\\\]|\\\\.)*?)(?: \\| ([a-z][a-z0-9_]*=\\S+(?: [a-z][a-z0-9_]*=\\S+)*))?$`);

const pad = (n) => String(n).padStart(2, '0');
const stampDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const stampTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const escapeText = (s) => s.replaceAll('\\', '\\\\').replaceAll('|', '\\|');
const unescapeText = (s) => s.replace(/\\(.)/g, '$1');

export function checkProject(project) {
  if (typeof project !== 'string' || !PROJECT_RE.test(project)) throw new Error('project must be lowercase letters, digits and dashes, starting with a letter or digit, at most 64 characters (for example tripplan)');
  return project;
}

export function checkStatus(status) {
  if (!STATUSES.includes(status)) throw new Error(`status must be one of ${STATUSES.join(', ')}`);
  return status;
}

export function checkText(text) {
  if (typeof text !== 'string' || text.trim() === '') throw new Error('the text must not be empty');
  if (/[\u0000-\u001f\u007f]/.test(text)) throw new Error('the text must be one line with no control characters');
  if (text.length > MAX_TEXT) throw new Error(`the text is longer than ${MAX_TEXT} characters`);
  return text.trim();
}

export function checkMetrics(metrics = []) {
  if (!Array.isArray(metrics)) throw new Error('metrics must be a list of name=value');
  if (metrics.length > MAX_METRICS) throw new Error(`at most ${MAX_METRICS} metrics`);
  for (const m of metrics) if (typeof m !== 'string' || !METRIC_RE.test(m)) throw new Error(`metric "${String(m).slice(0, 40)}" must look like fps=58 (a lowercase name, a number or short word)`);
  return metrics;
}

// plan-exempt — plans/261210-progress-writers/plan.md (Phase 2, T260 a and f): one file per machine, so no file is ever written by two machines. The machine name is MG_PROGRESS_HOST, else the machine's own name; it is cut
// down to lowercase letters, digits and dashes (at most 40, `unknown` when nothing is left), so it can never name a path outside the folder it is written in.
export function hostName(env = process.env) {
  const raw = env.MG_PROGRESS_HOST || os.hostname();
  return String(raw).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'unknown';
}

export function checkHost(host) {
  if (typeof host !== 'string' || !HOST_RE.test(host)) throw new Error('the machine name must be lowercase letters, digits and dashes, starting with a letter or digit, at most 40 characters');
  return host;
}

/** The file this machine writes a project's lines to, relative to the vault: `progress/<project>/<host>.md`. */
export const fileOf = (project, host = hostName()) => `progress/${checkProject(project)}/${checkHost(host)}.md`;

function readEntries(file) {
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = LINE_RE.exec(line);
    if (!m) continue;
    const [, date, time, status, text, metrics] = m;
    const entry = { date, time, status, text: unescapeText(text), metrics: metrics ? metrics.split(' ') : [] };
    if (Number.isNaN(whenOf(entry).getTime())) continue; // plan-exempt — plans/261210-progress-writers/plan.md (Phase 1, T250 d): a date or time that does not exist (99:99) is not a line
    out.push(entry);
  }
  return out;
}

// plan-exempt — plans/261210-progress-writers/plan.md (Phase 1, T250 and T260): which files hold the lines of a project. A vault that is synced between machines can hold a project in the old single file
// `progress/<project>.md`, in one file per machine `progress/<project>/<host>.md`, and in the copies a sync service makes when two machines wrote the same file. All of them are read.
export const HOST_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

// The names the services document for a second version of `<name>.md`: Dropbox "<name> (<user>'s conflicted copy <date>)", iCloud Drive "<name> 2", Syncthing "<name>.sync-conflict-<date>-<time>-<device>".
// Each holds a space, a bracket or `.sync-conflict-`, so none can be a valid project or host name. OneDrive adds the computer name to the file name; that cannot be told from a project name, so it is not recognised.
const COPY_NAMES = [
  /^(.+?) \(.*conflicted copy.*\)\.md$/,
  /^(.+?) \d{1,3}\.md$/,
  /^(.+?)\.sync-conflict-\d{8}-\d{6}-[A-Za-z0-9]+\.md$/,
];

/** The name a sync copy was made from (`game 2.md` gives `game`), or null when the file name is not one of the documented copy names. */
export function copyBaseOf(fileName) {
  for (const re of COPY_NAMES) {
    const m = re.exec(fileName);
    if (m) return m[1];
  }
  return null;
}

/** `Map(project -> { files, copies })` for the progress folder of a vault, paths relative to the vault: `files` are the old single file and the per-machine files, `copies` the sync copies. Reads names only. */
export function scanFiles(root) {
  const by = new Map();
  const slot = (project) => {
    if (!by.has(project)) by.set(project, { files: [], copies: [] });
    return by.get(project);
  };
  const dir = path.join(root, 'progress');
  let top;
  try {
    top = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return by; // no progress folder yet
  }
  for (const e of top) {
    if (e.isFile() && e.name.endsWith('.md')) {
      const stem = e.name.slice(0, -3);
      const base = PROJECT_RE.test(stem) ? null : copyBaseOf(e.name);
      if (PROJECT_RE.test(stem)) slot(stem).files.push(`progress/${e.name}`);
      else if (base && PROJECT_RE.test(base)) slot(base).copies.push(`progress/${e.name}`);
    } else if (e.isDirectory() && PROJECT_RE.test(e.name)) {
      let inner;
      try {
        inner = fs.readdirSync(path.join(dir, e.name), { withFileTypes: true });
      } catch {
        continue; // a folder that cannot be read counts for nothing
      }
      for (const f of inner) {
        if (!f.isFile() || !f.name.endsWith('.md')) continue;
        const stem = f.name.slice(0, -3);
        const base = HOST_RE.test(stem) ? null : copyBaseOf(f.name);
        if (HOST_RE.test(stem)) slot(e.name).files.push(`progress/${e.name}/${f.name}`);
        else if (base && HOST_RE.test(base)) slot(e.name).copies.push(`progress/${e.name}/${f.name}`);
      }
    }
  }
  for (const s of by.values()) {
    s.files.sort();
    s.copies.sort();
  }
  return by;
}

/** The lines of several files as one list; a line that is the same in two of them (same time, status, text and numbers) counts once. */
function readUnion(root, rels) {
  const seen = new Set();
  const out = [];
  for (const rel of rels) {
    for (const e of readEntries(path.join(root, rel))) {
      const key = `${e.date} ${e.time}|${e.status}|${e.text}|${e.metrics.join(' ')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(e);
    }
  }
  return out;
}

/** One sentence for a person or an agent when sync copies were read, '' when there are none. `rows` come from listProjects, or are `[showProject(...)]`. */
export function conflictWarning(rows) {
  const names = rows.flatMap((r) => r.conflicts ?? []);
  if (names.length === 0) return '';
  const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? `, and ${names.length - 3} more` : '');
  const many = names.length !== 1;
  return `${names.length} file${many ? 's' : ''} in progress/ look${many ? '' : 's'} like ${many ? 'conflicted copies' : 'a conflicted copy'} made by a sync tool (${shown}). ${many ? 'Their lines are' : 'Its lines are'} included here; compare ${many ? 'them' : 'it'} with the main file and delete ${many ? 'them' : 'it'} once merged.`;
}

const whenOf = (e) => new Date(`${e.date}T${e.time}:00`);

function append(root, rel, lines, auditFile) {
  const v = checkWrite({ root, path: rel, content: lines.join('\n'), allowedDirs: ['progress'], source: 'server', auditFile });
  if (!v.allow) throw new Error(`write refused (${v.rule}): ${v.reason}`);
  const abs = path.join(root, rel);
  const fresh = !fs.existsSync(abs);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (fresh) {
    const project = path.basename(path.dirname(rel));
    const host = path.basename(rel, '.md');
    fs.writeFileSync(abs, `---\ntype: progress\nproject: ${project}\nhost: ${host}\n---\n# ${project}: progress (${host})\n\n${lines.join('\n')}\n`);
  } else {
    const size = fs.statSync(abs).size;
    let needNewline = false;
    if (size > 0) {
      const fd = fs.openSync(abs, 'r');
      const last = Buffer.alloc(1);
      fs.readSync(fd, last, 0, 1, size - 1);
      fs.closeSync(fd);
      needNewline = last[0] !== 0x0a;
    }
    fs.appendFileSync(abs, `${needNewline ? '\n' : ''}${lines.join('\n')}\n`);
  }
  return fresh;
}

/**
 * Appends one line. Everything is checked before a byte is written: a refused call creates no file. Returns `{ path, line, created }`.
 * `known` (the names of the projects that exist, see knownProjects) turns on the name guard of T191: a name that is new but looks like an existing one is refused unless `allowNew`.
 */
export function addProgress(root, { project, status, text, metrics = [], now = new Date(), auditFile, known = null, allowNew = false, host = hostName() }) {
  checkProject(project);
  checkStatus(status);
  const clean = checkText(text);
  checkMetrics(metrics);
  if (known) checkNewName(project, known, allowNew); // plan-exempt — plans/261209-progress-route/plan.md (Phase 1, T191)
  const line = `- ${stampDate(now)} ${stampTime(now)} | ${status} | ${escapeText(clean)}${metrics.length ? ` | ${metrics.join(' ')}` : ''}`;
  const rel = fileOf(project, host);
  const created = append(root, rel, [line], auditFile);
  return { path: rel, line, created };
}

/** The line `addProgress` would write, checked the same way, and nothing written. `project` may be left out (the project is worked out from the folder when the line is written): then `path` is null. */
export function previewProgress({ project, status, text, metrics = [], now = new Date(), host = hostName() }) {
  if (project !== undefined) checkProject(project);
  checkStatus(status);
  const clean = checkText(text);
  checkMetrics(metrics);
  return { path: project === undefined ? null : fileOf(project, host), line: `- ${stampDate(now)} ${stampTime(now)} | ${status} | ${escapeText(clean)}${metrics.length ? ` | ${metrics.join(' ')}` : ''}` };
}

function describe(project, entries, now, staleDays) {
  const last = entries.reduce((a, b) => (`${b.date} ${b.time}` >= `${a.date} ${a.time}` ? b : a)); // the latest in time (a plan imported later adds older lines after newer ones); a tie goes to the later line
  const byStatus = {};
  for (const e of entries) byStatus[e.status] = (byStatus[e.status] ?? 0) + 1;
  const ageDays = Math.max(0, Math.floor((now.getTime() - whenOf(last).getTime()) / DAY_MS));
  return { project, entries: entries.length, last: { ...last, at: `${last.date} ${last.time}` }, age_days: ageDays, stale: ageDays > staleDays, stale_days: staleDays, by_status: byStatus };
}

const asRoots = (r) => (typeof r === 'string' ? [{ name: null, root: r }] : r);

// plan-exempt — plans/261209-progress-auto/plan.md (Phase 1, T170 and T171): a project can name the folder its work happens in. Looking at that folder costs one walk, only when the log is read: no process stays in the
// background, no model is asked, and git is not needed. It says "something changed since the last line", never what it means: the meaning is for the person or the agent to write.
export const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.cache', 'target', 'venv', '.venv', '__pycache__', '.next', '.turbo']);
export const ACTIVITY_MAX_FILES = 20000;
export const ACTIVITY_BUDGET_MS = 300;
// plan-exempt — plans/261210-progress-writers/plan.md (Phase 2, T262): the watched folders are kept per machine, because a folder is a path on ONE machine. `progress/.watch/<host>.json` is this machine's; the old shared
// `progress/.watch.json` is still read (this machine's entries win) and is never rewritten by a new watch.
const legacyWatchFile = (root) => path.join(root, 'progress', '.watch.json');
const hostWatchFile = (root, host) => path.join(root, 'progress', '.watch', `${checkHost(host)}.json`);

function readWatchObject(file) {
  try {
    const o = JSON.parse(fs.readFileSync(file, 'utf8'));
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch {
    return {}; // not there, or not JSON: the same as nothing watched (the log itself is never put at risk by it)
  }
}

// A project can work in several folders (a backend and a frontend repository). In the file one folder is a plain string, the shape older versions read, and several are a list, which an older version skips.
const foldersOf = (value) => [...new Set([value].flat().filter((f) => typeof f === 'string' && f !== ''))];
/** The folders of one project in the answer of `readWatch`. An own property only: `constructor` is a valid project name. */
const watchedFolders = (watch, project) => (Object.hasOwn(watch, project) ? watch[project] : []);

/** `{ project: [folder, ...] }` this machine watches in a vault: the old shared file first, then the file of this machine, which wins for a project both hold. */
export function readWatch(root, { host = hostName() } = {}) {
  const both = { ...readWatchObject(legacyWatchFile(root)), ...readWatchObject(hostWatchFile(root, host)) };
  return Object.fromEntries(Object.entries(both).map(([project, value]) => [project, foldersOf(value)]).filter(([, folders]) => folders.length > 0));
}

function writeWatch(root, host, project, folders) {
  const file = hostWatchFile(root, host);
  const mine = readWatchObject(file);
  mine[project] = folders.length === 1 ? folders[0] : folders;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(mine, null, 2)}\n`);
}

function absoluteFolder(folder) {
  if (typeof folder !== 'string' || folder.trim() === '') throw new Error('give the folder the project works in');
  const expanded = folder.replace(/^~(?=\/|$)/, os.homedir());
  if (!path.isAbsolute(expanded)) throw new Error('the folder must be an absolute path (or start with ~)');
  return path.resolve(expanded);
}

/** Adds a folder a project works in, on this machine; the folders it already has stay. The folder must be an existing absolute path (`~` is expanded); it is kept as its real path. A folder another project of the vault holds is refused. */
export function watchProject(root, project, folder, { host = hostName() } = {}) {
  checkProject(project);
  const expanded = absoluteFolder(folder);
  if (!fs.existsSync(expanded) || !fs.statSync(expanded).isDirectory()) throw new Error(`${expanded} is not a folder`);
  const real = fs.realpathSync(expanded);
  const watch = readWatch(root, { host });
  const holder = Object.keys(watch).find((p) => p !== project && watch[p].includes(real));
  if (holder) throw new Error(`${real} is already watched for "${holder}": a folder belongs to one project, so stop watching it there first`);
  const folders = foldersOf([...watchedFolders(watch, project), real]);
  writeWatch(root, host, project, folders);
  return { project, folder: real, folders, file: path.join('progress', '.watch', `${host}.json`) };
}

/**
 * Stops watching one folder of a project on this machine (it may be gone from the disk), or all of them when no folder is given, also when only the old shared file holds them.
 * `removed` says whether something was watched, `folders` what is still watched. The progress files are not touched.
 */
export function unwatchProject(root, project, { host = hostName(), folder } = {}) {
  checkProject(project);
  if (folder !== undefined) {
    const held = watchedFolders(readWatch(root, { host }), project);
    const given = absoluteFolder(folder);
    const gone = held.find((f) => f === given || f === realOrNull(given));
    if (!gone) throw new Error(`${given} is not a watched folder of ${project}${held.length ? ` (watched: ${held.join(', ')})` : ''}`);
    const folders = held.filter((f) => f !== gone);
    if (folders.length > 0) {
      writeWatch(root, host, project, folders);
      return { project, removed: true, folders };
    }
  }
  let removed = false;
  for (const file of [hostWatchFile(root, host), legacyWatchFile(root)]) {
    const watch = readWatchObject(file);
    if (!Object.hasOwn(watch, project)) continue;
    delete watch[project];
    fs.writeFileSync(file, `${JSON.stringify(watch, null, 2)}\n`);
    removed = true;
  }
  return { project, removed, folders: [] };
}

/**
 * How many files of `folder` changed after `sinceMs`, and when the newest change was. It skips SKIP_DIRS, every name that starts with a dot and the folders in `skip` (the progress folders of the vaults),
 * and stops at `maxFiles` files or `budgetMs` milliseconds with `partial: true`: a huge folder is cut, never waited for.
 */
export function activityOf(folder, sinceMs, { skip = [], maxFiles = ACTIVITY_MAX_FILES, budgetMs = ACTIVITY_BUDGET_MS, clock = () => Date.now() } = {}) {
  const started = clock();
  let scanned = 0;
  let changed = 0;
  let newest = 0;
  let partial = false;
  const stack = [folder];
  walk: while (stack.length) {
    const dir = stack.pop();
    if (skip.includes(path.resolve(dir))) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue; // a folder that cannot be read counts for nothing
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) stack.push(abs);
        continue;
      }
      if (!e.isFile()) continue;
      scanned += 1;
      if (scanned > maxFiles || clock() - started > budgetMs) { partial = true; break walk; }
      let m;
      try {
        m = fs.statSync(abs).mtimeMs;
      } catch {
        continue; // gone between the listing and the stat
      }
      if (m > newest) newest = m;
      if (m > sinceMs) changed += 1;
    }
  }
  return { changed, newest: newest || null, scanned, partial };
}

const stampOf = (ms) => { const d = new Date(ms); return `${stampDate(d)} ${stampTime(d)}`; };

function emptyRow(project, staleDays) {
  return { project, entries: 0, last: null, age_days: null, stale: false, stale_days: staleDays, by_status: {}, message: 'nothing recorded yet' };
}

const isInside = (folder, parent) => folder === parent || folder.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);
/** Whether the walk of `parent` already reaches `folder`: inside it, and not under a name the walk skips. */
const walkReaches = (parent, folder) => folder !== parent && isInside(folder, parent) && !path.relative(parent, folder).split(path.sep).some((name) => name.startsWith('.') || SKIP_DIRS.has(name));

/** `activityOf` over all folders of a project, inside the limits of ONE walk. Each folder gets an equal share of what is left, so a large first one cannot hide the changes in the next; what it does not use goes to the others. */
function activityOfAll(folders, sinceMs, { skip = [], maxFiles = ACTIVITY_MAX_FILES, budgetMs = ACTIVITY_BUDGET_MS, clock = () => Date.now() } = {}) {
  const started = clock();
  const sum = { changed: 0, newest: null, scanned: 0, partial: false };
  const walks = folders.filter((f) => !folders.some((parent) => walkReaches(parent, f)));
  for (const [i, folder] of walks.entries()) {
    const share = walks.length - i;
    const left = { maxFiles: Math.ceil((maxFiles - sum.scanned) / share), budgetMs: (budgetMs - (clock() - started)) / share };
    if (left.maxFiles <= 0 || left.budgetMs <= 0) { sum.partial = true; break; }
    const a = activityOf(folder, sinceMs, { skip, clock, ...left });
    sum.changed += a.changed;
    sum.scanned += a.scanned;
    sum.newest = Math.max(sum.newest ?? 0, a.newest ?? 0) || null;
    sum.partial ||= a.partial;
  }
  return sum;
}

// plan: plans/261223-progress-same-minute/plan.md. A line keeps the minute, not the second: a change of that same minute counts as recorded. Counted as new, it made every line written right after an edit ask for itself again.
const MINUTE_MS = 60 * 1000;
const sinceOf = (row) => (row.last ? whenOf(row.last).getTime() + MINUTE_MS - 1 : 0);
const progressDirs = (roots) => asRoots(roots).map(({ root }) => path.resolve(root, 'progress'));

/** The sentence for watched folders of `project` that are not on the disk, each with the command that takes it out of the vault that holds it. */
function goneNote(project, gone, roots) {
  const holderOf = (folder) => asRoots(roots).find(({ root }) => watchedFolders(readWatch(root), project).includes(folder)).root;
  return `watched but not there now: ${gone.map((f) => `${f} (take it out with: mg progress watch ${project} "${f}" --remove --root "${holderOf(f)}")`).join('; ')}`;
}

/**
 * The row of a project with `activity` and `unlogged` added when it has watched folders; any other row as it was (no new key). `activity.folder` is one text for a screen, `activity.folders` the list.
 * `activity_note` names the watched folders that are not on the disk: a repository that moved keeps its old path until someone takes it out.
 */
function withActivity({ row, folders }, roots, opts = {}) {
  if (folders.length === 0) return row;
  const there = folders.filter((f) => fs.existsSync(f));
  const gone = folders.filter((f) => !there.includes(f));
  const note = gone.length ? { activity_note: goneNote(row.project, gone, roots) } : {};
  if (there.length === 0) return { ...row, activity: null, ...note, unlogged: false };
  const a = activityOfAll(there, sinceOf(row), { skip: progressDirs(roots), ...opts });
  return { ...row, activity: { changed: a.changed, newest: a.newest ? stampOf(a.newest) : null, partial: a.partial, folder: there.join(', '), folders: there }, ...note, unlogged: a.changed > 0 };
}

/**
 * One item `{ row, folders }` per project of the vaults (or only the project `only`), without looking into a watched folder: that is `withActivity`, which costs a walk.
 * A project kept in two vaults counts once: the row is its latest line, `folders` are those of every vault, because the vault that names a folder need not be the one written to.
 * A project that is watched and never written has a row with no line.
 */
function collect(roots, { now, staleDays, only }) {
  const items = new Map();
  const wanted = (project) => only === undefined || project === only;
  for (const { name, root } of asRoots(roots)) {
    for (const [project, slot] of scanFiles(root)) {
      if (!wanted(project)) continue;
      const entries = readUnion(root, [...slot.files, ...slot.copies]);
      if (entries.length === 0) continue;
      const row = { ...describe(project, entries, now, staleDays), vault: name, ...(slot.copies.length ? { conflicts: slot.copies } : {}) };
      const held = items.get(project);
      if (!held?.row.last || held.row.last.at < row.last.at) items.set(project, { row, folders: held?.folders ?? [] });
    }
    for (const [project, folders] of Object.entries(readWatch(root))) {
      if (!PROJECT_RE.test(project) || !wanted(project)) continue;
      const held = items.get(project) ?? { row: { ...emptyRow(project, staleDays), vault: name }, folders: [] };
      items.set(project, { row: held.row, folders: foldersOf([...held.folders, ...folders]) });
    }
  }
  return [...items.values()];
}

const attention = (r) => Number(Boolean(r.stale || r.unlogged));
const ageOf = (r) => r.age_days ?? 1e9;

/** The report of one project, or `{ project, entries: 0, message }` when nothing is recorded (not an error). `roots` is a folder or `[{ name, root }]` (the vault with the latest line wins). */
export function showProject(roots, project, { now = new Date(), staleDays = DEFAULT_STALE_DAYS, activity = {} } = {}) {
  checkProject(project);
  const [item] = collect(roots, { now, staleDays, only: project });
  return item ? withActivity(item, roots, activity) : { project, entries: 0, message: 'nothing recorded yet' };
}

/** Every project of the vaults, those that need a look first (stale, or changed without a line) and the oldest of them first, then the rest. */
export function listProjects(roots, { now = new Date(), staleDays = DEFAULT_STALE_DAYS, activity = {} } = {}) {
  return collect(roots, { now, staleDays }).map((item) => withActivity(item, roots, activity)).sort((a, b) => (attention(b) - attention(a)) || (ageOf(b) - ageOf(a)) || a.project.localeCompare(b.project));
}

const when = (r) => (r.last ? 'the last line' : 'you began watching');
const activityNote = (r) => (r.activity?.changed > 0 ? ` | ${r.activity.changed}${r.activity.partial ? '+' : ''} file${r.activity.changed === 1 ? '' : 's'} changed since ${when(r)} (newest ${r.activity.newest}): record what they mean with mg_progress_add` : '');

/** What the walks of one summary may take together, in milliseconds: the start hook of omp waits 2 seconds for the whole command and then shows nothing. */
export const BRIEF_BUDGET_MS = 600;

/**
 * The text a SessionStart hook puts in front of an agent, each project as its last line. Empty when nothing is recorded or watched.
 * The project whose watched folder holds `cwd` comes FIRST and says `(this folder)`, then the live projects (newest line first, then those with no line yet),
 * then the stale ones, so the trim to `cap` drops what nobody works on. Only a project whose line still fits is walked, inside BRIEF_BUDGET_MS for all of them; when the budget is used up the lines stay and only the count of changed files is left out.
 */
export function briefText(roots, { now = new Date(), staleDays = DEFAULT_STALE_DAYS, cap = BRIEF_CAP, activity = {}, cwd } = {}) {
  const here = cwd ? resolveProject(roots, cwd)?.project : undefined;
  const group = (r) => (r.project === here ? 0 : r.stale ? 2 : 1);
  const lastAt = (r) => r.last?.at ?? '';
  const items = collect(roots, { now, staleDays }).sort(({ row: a }, { row: b }) => (group(a) - group(b)) || lastAt(b).localeCompare(lastAt(a)) || a.project.localeCompare(b.project));
  if (items.length === 0) return '';
  const lineOf = (r) => {
    const name = r.project === here ? `${r.project} (this folder)` : r.project;
    return r.last
      ? `- ${name}: ${r.last.status} (${r.last.at}, ${r.age_days} day${r.age_days === 1 ? '' : 's'} ago)${r.stale ? ` STALE: no update for more than ${staleDays} days` : ''}: ${r.last.text}${r.last.metrics.length ? ` [${r.last.metrics.join(' ')}]` : ''}${activityNote(r)}`
      : `- ${name}: nothing recorded yet${activityNote(r)}`;
  };
  const { clock = () => Date.now(), budgetMs = ACTIVITY_BUDGET_MS } = activity;
  const started = clock();
  const head = 'Progress log (progress/, kept by `mg progress`; add a line with `mg progress add`):';
  const warn = conflictWarning(items.map((i) => i.row));
  let out = warn ? `${head}\n- ${warn}` : head; // plan-exempt — plans/261210-progress-writers/plan.md (Phase 1, T250 c): the copies read are named, inside the cap
  const fits = (line) => out.length + line.length + 1 <= cap;
  for (const item of items) {
    let line = lineOf(item.row);
    if (fits(line)) line = lineOf(withActivity(item, roots, { ...activity, budgetMs: Math.min(budgetMs, BRIEF_BUDGET_MS - (clock() - started)) }));
    if (!fits(line)) { out += '\n- (more projects: mg progress list)'; break; }
    out += `\n${line}`;
  }
  return out;
}

/** The entries of the Changelog section of a plan: table rows `| date | phase | note |` and lines `- date: text` or `- date — text`. */
export function changelogOf(markdown) {
  const lines = markdown.split('\n');
  const start = lines.findIndex((l) => /^##\s+Changelog\s*$/i.test(l));
  if (start < 0) return [];
  const out = [];
  for (const raw of lines.slice(start + 1)) {
    if (/^##\s/.test(raw)) break;
    const row = /^\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*$/.exec(raw);
    if (row) { out.push({ date: row[1], text: [row[2], row[3]].filter(Boolean).join(': ') }); continue; }
    const bullet = /^-\s+(\d{4}-\d{2}-\d{2})\s*(?::|—|-)\s*(.+)$/.exec(raw);
    if (bullet) out.push({ date: bullet[1], text: bullet[2] });
  }
  return out;
}

const oneLine = (s) => s.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
const fit = (s) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 3)}...` : s);

/** Copies the Changelog of a plan into the project's progress file as `note` lines (time 00:00). Lines already there (same date and text) are skipped, so it can be run again. */
export function importPlan(root, project, planFile, { auditFile } = {}) {
  checkProject(project);
  const md = fs.readFileSync(planFile, 'utf8');
  const rel = fileOf(project);
  const slot = scanFiles(root).get(project);
  const have = new Set((slot ? readUnion(root, [...slot.files, ...slot.copies]) : []).map((e) => `${e.date}|${e.text}`)); // plan-exempt — plans/261210-progress-writers/plan.md (Phase 1, T250): a line that exists only in a copy is not added again
  const fresh = [];
  let skipped = 0;
  for (const c of changelogOf(md)) {
    const text = fit(oneLine(c.text));
    if (!text) continue;
    if (have.has(`${c.date}|${text}`)) { skipped += 1; continue; }
    have.add(`${c.date}|${text}`);
    fresh.push(`- ${c.date} 00:00 | note | ${escapeText(text)}`);
  }
  if (fresh.length) append(root, rel, fresh, auditFile);
  return { path: rel, added: fresh.length, skipped };
}

/**
 * The folders a command that only LOOKS reads: `--root` or MG_PROGRESS_ROOT (one folder); the vault named; else EVERY vault of vaults.yaml that is switched on, whatever its mode (a project may be
 * written into one vault and be read from another, and a person should not have to know which); else `fallbackRoot` when there is no vaults file. Returns `[{ name, root }]`.
 */
export function lookRoots(env = process.env, { root, vault, fallbackRoot } = {}) {
  const chosen = root || env.MG_PROGRESS_ROOT;
  if (chosen) return [{ name: null, root: path.resolve(chosen) }];
  const cfg = readVaultConfig({ env });
  if (vault !== undefined) return [{ name: vault, root: lookVaultRoot(env, { name: vault }) }];
  if (cfg) return cfg.vaults.map((v) => ({ name: v.name, root: v.path }));
  if (fallbackRoot) return [{ name: null, root: fallbackRoot }];
  throw new Error('no folder to read the progress log from: give --root <folder>, set MG_PROGRESS_ROOT, or write a vault with mg memory init');
}

const git = (root, args, run = execFileSync) => run('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/**
 * Commits only `progress/` of a git vault, at most once an hour (`force` skips the wait). It never pushes and never touches another file, staged or not (`git commit --only`).
 * The repository's own hooks run: a commit they refuse throws, the line stays on the disk. Returns `{ committed: true, ... }` or `{ committed: false, reason }`.
 */
export function syncProgress(root, { now = new Date(), force = false, run = execFileSync } = {}) {
  let top;
  try {
    top = git(root, ['rev-parse', '--show-toplevel'], run);
  } catch {
    return { committed: false, reason: 'not a git folder, nothing to commit' };
  }
  if (!fs.existsSync(path.join(root, 'progress'))) return { committed: false, reason: 'no progress/ folder yet' };
  const pending = git(root, ['status', '--porcelain', '--untracked-files=all', '--', 'progress/'], run); // plan-exempt — plans/261210-progress-writers/plan.md (Phase 2, T260 e): a new project folder holding two machine files counts as two files, not as one folder
  if (pending === '') return { committed: false, reason: 'no change in progress/' };
  if (!force) {
    const last = git(root, ['log', '-1', '--format=%ct', '--', 'progress/'], run); // the last commit that touched progress/, whoever made it
    if (last !== '' && now.getTime() - Number(last) * 1000 < SYNC_EVERY_MS) return { committed: false, reason: 'the last progress commit is less than an hour old' };
  }
  const files = pending.split('\n').length;
  git(root, ['add', '--', 'progress/'], run);
  git(root, ['commit', '--only', '-m', `progress: ${files} file${files === 1 ? '' : 's'} updated`, '--', 'progress/'], run);
  return { committed: true, files, repository: top };
}

// plan-exempt — plans/261223-public-pm-ready/plan.md (Phase 4): the push of the progress commits, for a person who wants the log on a second computer.
export const PUSH_EVERY_MS = 24 * 60 * 60 * 1000;
const NETWORK_MS = 20_000;

/** owner/repo of a github.com remote, or null. An ssh host alias of the form `github.com-<name>` counts; any other host does not, whatever it starts with. */
export function githubRepo(url) {
  const m = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com(?:-[\w-]+)?[:/])([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url);
  return m ? `${m[1]}/${m[2]}` : null;
}

/** Is the remote known to be private? Asks GitHub through the person's own `gh`. Anything that cannot be asked is not known, and not known means no push. */
function remoteIsPrivate(url, run) {
  const repo = githubRepo(url);
  if (!repo) return false;
  try {
    return run('gh', ['api', `repos/${repo}`, '--jq', '.private'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: NETWORK_MS }).trim() === 'true';
  } catch {
    return false;
  }
}

/**
 * Pushes the commits of `progress/`, at most once a day (`force` skips the wait). It refuses unless every address it would push to is known to be private, and unless every commit that would go out is a
 * plain one that touches only `progress/`, seen after the fetch. It never forces: when another computer pushed first, it rebases on it, and only with a clean working tree.
 * Returns `{ pushed: true, commits }` or `{ pushed: false, reason }`.
 */
export function pushProgress(root, { now = new Date(), force = false, run = execFileSync, isPrivate = remoteIsPrivate } = {}) {
  const quiet = (cmd, args, opts) => run(cmd, args, { ...opts, timeout: NETWORK_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  const waiting = () => Number(git(root, ['rev-list', '--count', '@{upstream}..HEAD'], run));
  let upstream;
  try {
    upstream = git(root, ['rev-parse', '--abbrev-ref', '@{upstream}'], run);
  } catch {
    return { pushed: false, reason: 'the branch has no upstream to push to (set it once with: git push -u origin <branch>)' };
  }
  if (waiting() === 0) return { pushed: false, reason: 'nothing to push' };
  const stamp = path.resolve(root, git(root, ['rev-parse', '--git-path', 'mg-progress-push'], run));
  if (!force && fs.existsSync(stamp) && now.getTime() - fs.statSync(stamp).mtimeMs < PUSH_EVERY_MS) return { pushed: false, reason: 'the last push was tried less than a day ago' };
  fs.writeFileSync(stamp, ''); // the try counts, not the success: with no network a line would otherwise wait for a timeout every time
  fs.utimesSync(stamp, now, now);
  const remote = upstream.split('/')[0];
  const addresses = git(root, ['remote', 'get-url', '--push', '--all', remote], run).split('\n'); // `git push` sends to all of them
  if (!addresses.every((url) => isPrivate(url, run))) return { pushed: false, reason: `${remote} is not known to be a private GitHub repository (checked with gh), so nothing was sent` };
  git(root, ['fetch', '--quiet', remote], quiet);
  // After the fetch: a history the other side rewrote would bring back what was taken out of it.
  const prefix = path.posix.join(git(root, ['rev-parse', '--show-prefix'], run), 'progress/');
  const other = git(root, ['log', '--format=', '--name-only', '@{upstream}..HEAD'], run).split('\n').filter((f) => f && !f.startsWith(prefix));
  if (other.length) return { pushed: false, reason: `other work is waiting to be pushed too (${other[0]}${other.length > 1 ? ` and ${other.length - 1} more` : ''}); push it yourself` };
  if (git(root, ['rev-list', '--count', '--merges', '@{upstream}..HEAD'], run) !== '0') return { pushed: false, reason: 'a merge is waiting to be pushed, and it can hold other work: push it yourself' };
  if (git(root, ['rev-list', '--count', 'HEAD..@{upstream}'], run) !== '0') {
    if (git(root, ['status', '--porcelain', '--untracked-files=no'], run) !== '') return { pushed: false, reason: 'another computer pushed first and this folder has uncommitted changes: commit them, then run git pull --rebase' };
    try {
      git(root, ['rebase', '--quiet', '@{upstream}'], run);
    } catch (e) {
      git(root, ['rebase', '--abort'], run);
      throw e;
    }
  }
  const commits = waiting();
  git(root, ['push', '--quiet', remote, `HEAD:${upstream.slice(remote.length + 1)}`], quiet);
  return { pushed: true, commits };
}

// plan-exempt — plans/261209-progress-route/plan.md (Phase 1, T190): the project a folder belongs to. Rules, not a model: the watched folder that contains the working folder, the longest one when they nest
// (WakaTime does the same kind of thing: an explicit file or map first, then detection, and the most specific path wins). No process stays behind and nothing is asked of a model.
const realOrNull = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return null; // a folder that is gone matches nothing
  }
};

/** Every project that has a watched folder, in every vault: `[{ project, folder, vault }]` (folders that are gone are left out). */
export function watchedProjects(roots) {
  const out = [];
  for (const { name, root } of asRoots(roots)) {
    for (const [project, folders] of Object.entries(readWatch(root))) {
      if (!PROJECT_RE.test(project)) continue;
      for (const folder of folders) {
        const real = realOrNull(folder);
        if (real) out.push({ project, folder: real, vault: name });
      }
    }
  }
  return out;
}

/** The project whose watched folder contains `cwd`; the longest folder wins, and a folder is not matched by a name that only starts the same (`/ab` is not inside `/a`). Null when none does. */
export function resolveProject(roots, cwd = process.cwd()) {
  const here = realOrNull(cwd);
  if (!here) return null;
  let best = null;
  for (const w of watchedProjects(roots)) {
    if (isInside(here, w.folder) && (!best || w.folder.length > best.folder.length)) best = w;
  }
  return best;
}

// plan-exempt — plans/261210-default-project/plan.md (Phase 1, T280): a person who does not think in projects (a trip, a thesis, the house) still needs somewhere to write. When no folder is watched in any vault there is nothing to choose
// from, so a line with no project name goes to `general`. As soon as something is watched the old rule stays: outside a watched folder the call is refused and the watched projects are listed, so an agent is asked to choose instead of filling `general`.
export const DEFAULT_PROJECT = 'general';

/** The project a line with no name belongs to: `{ project, from: 'folder' }` for the watched folder that holds `cwd`, `{ project: 'general', from: 'default' }` when nothing is watched anywhere, else null (the caller asks for a name). */
export function projectForNewLine(roots, cwd = process.cwd()) {
  const found = resolveProject(roots, cwd);
  if (found) return { project: found.project, from: 'folder' };
  return watchedProjects(roots).length === 0 ? { project: DEFAULT_PROJECT, from: 'default' } : null;
}

// plan-exempt — plans/261209-progress-nudge/plan.md (Phase 1, T220): whether the working folder is a watched project with files changed after its last line
/**
 * `{ project, changed, newest, partial, folder }` when `cwd` is inside a watched folder that has files changed after the project's last line (a project with no line yet counts: every file is newer); null otherwise. Reads only.
 * Only the folder that holds `cwd` is looked at: what another session changes in another folder of the project is for that session to record. `opts.activity` passes limits to the walk.
 */
export function nudgeFor(roots, cwd = process.cwd(), opts = {}) {
  const found = resolveProject(roots, cwd);
  if (!found) return null;
  const [{ row }] = collect(roots, { now: new Date(), staleDays: DEFAULT_STALE_DAYS, only: found.project });
  const a = activityOf(found.folder, sinceOf(row), { skip: progressDirs(roots), ...opts.activity });
  if (a.changed === 0) return null;
  return { project: found.project, changed: a.changed, newest: stampOf(a.newest), partial: a.partial, folder: found.folder };
}

/** The one instruction handed to an agent whose turn ends with unrecorded changes. It names the project (the agent need not work it out from a folder) and asks for apply:true so one call is enough. */
export function nudgeText({ project, changed, partial }) {
  return `Files changed in "${project}" (${changed}${partial ? '+' : ''} since its last progress line). Before you finish, call mg_progress_add once with project "${project}", apply: true, status (in-progress, done, blocked or note) and text (one sentence saying what changed and why). Then end your reply.`;
}

/** The names of the projects that exist: a progress file in any layout or a watched folder, in any vault. */
export function knownProjects(roots) {
  const names = new Set();
  for (const { root } of asRoots(roots)) {
    for (const project of scanFiles(root).keys()) names.add(project); // plan-exempt — plans/261210-progress-writers/plan.md (Phase 1, T250): every layout counts
    for (const project of Object.keys(readWatch(root))) if (PROJECT_RE.test(project)) names.add(project);
  }
  return names;
}

const withinOne = (a, b) => {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  return long.slice(i + 1) === short.slice(i);
};

/** The existing project a new name is probably a slip for, or null: the same without the dashes (`trip-plan`, `tripplan`), or one letter apart when both names are at least 8 characters long. */
export function similarProject(name, known) {
  if (known.has(name)) return null;
  const squash = (s) => s.replaceAll('-', '');
  for (const k of known) {
    if (squash(k) === squash(name)) return k;
    if (name.length >= 8 && k.length >= 8 && withinOne(name, k)) return k;
  }
  return null;
}

/** Throws when `name` is new and looks like an existing one, naming the one it looks like; `allowNew` is the person saying "yes, a different project". */
export function checkNewName(name, known, allowNew = false) {
  const like = similarProject(name, known);
  if (like && !allowNew) throw new Error(`"${name}" is not a project yet and looks like "${like}": did you mean "${like}"? (add --new, or new: true, if it really is a different project)`);
}
