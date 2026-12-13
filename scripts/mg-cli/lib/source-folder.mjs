// plan: plans/261124-source-adapters/plan.md (Phase 3, approved: APPROVE: build 261124-source-adapters)
// ADR: docs/decisions/2026-11-24-source-adapters.md (sections 2 to 4)
// living-docs-exempt — mg-cli host lib (reads a folder of exported files, writes the MemoryGrid vault), not a docs/features doc.
//
// The `folder` source, role `comments`. A person exports the comments of a tool into a folder (Google Drive `comments.list` as JSON, a Notion or
// Linear export, or a Markdown file of lines) and this turns every file into one history file of the vault, in the format the other sources use:
//   derived/folder/<scope>/<document>.md     key `folder:<scope>/<document>`, one line per comment under `## Dòng thời gian`
// so the comment reader, the ranker and `mg proposals` see it like Backlog or GitHub. Nothing is written to the folder, and nothing outside it is read:
// a symbolic link is never followed, a file larger than 1 MiB or a folder with more than 5,000 files is refused, and a name is made safe before it
// becomes a file name. A file that cannot be used is COUNTED with its reason, never skipped silently. Secrets are removed from every line before it is stored.
//
// Two export shapes are read (an extension decides, from the table PARSERS):
//   .json  { "title": "...", "comments": [ { "id", "author": { "displayName" }, "content", "createdTime", "replies": [ ... ] } ] }  or a bare list of comments
//          (the field names of Google Drive, GitHub and Linear are accepted: author|actor|user|by, content|text|body|comment, createdTime|created|created_at|ts|time|date)
//   .md    optional front matter with `title:`, then one comment per line:  - 2026-11-20T10:00:00Z | Nam | the text of the comment
import { createHash } from 'node:crypto';
import { hostname, homedir } from 'node:os';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { NOTICE, atomicWrite, clip, redactLine, stripBlobs, line } from './line-format.mjs'; // plan-exempt — plans/261124-source-adapters/plan.md (Phase 5): core only, so the folder source can ship in the engine
import { parseLine, byTsToken, readRetention, retentionFrontmatter, summarySection } from './timeline-retention.mjs';

export const SCOPE_RE = /^[a-z0-9][a-z0-9._-]*$/;
export const MAX_FILES = 5000;
export const MAX_BYTES = 1_048_576;
export const MAX_DEPTH = 3;
const HEADING = '## Dòng thời gian';
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const folderDir = (root) => path.join(root, 'derived', 'folder');
const statePath = (root) => path.join(folderDir(root), '_state.json');
export function readFolderState(root) {
  const file = statePath(root);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { fetcher: null, scopes: {} };
}

const hash = (text, n) => createHash('sha256').update(text).digest('hex').slice(0, n);
const firstString = (...values) => values.find((v) => typeof v === 'string' && v.trim())?.trim() ?? '';
const isoSeconds = (raw) => {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().replace(/\.\d{3}Z$/, 'Z');
};

/* ------------------------------------------------------------------ parsing one file */

function commentOf(raw, parentId = null) {
  const id = firstString(String(raw?.id ?? ''));
  const ts = isoSeconds(firstString(raw?.createdTime, raw?.created, raw?.created_at, raw?.ts, raw?.time, raw?.date));
  const actor = firstString(raw?.author?.displayName, raw?.author?.name, typeof raw?.author === 'string' ? raw.author : '', raw?.actor, raw?.user?.login, raw?.user?.name, raw?.by);
  const body = firstString(raw?.content, raw?.text, raw?.body, raw?.comment);
  const safeId = id.replace(/[^A-Za-z0-9_-]/g, '');
  const own = safeId || `h${hash(`${ts}|${actor}|${body}`, 12)}`;
  return { id: parentId ? `${parentId}.r${own}` : own.startsWith('h') ? own : `c${own}`, ts, actor, body };
}

function parseJson(text) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data?.comments;
  if (!Array.isArray(list)) throw new Error('no list of comments (expected a list, or an object with "comments")');
  const comments = [];
  for (const raw of list) {
    const c = commentOf(raw);
    comments.push(c);
    for (const reply of Array.isArray(raw?.replies) ? raw.replies : []) comments.push(commentOf(reply, c.id));
  }
  return { title: firstString(data?.title, data?.name), comments };
}

function parseMarkdown(text) {
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const title = firstString(/^title: (.*)$/m.exec(front?.[1] ?? '')?.[1]?.replace(/^"|"$/g, ''));
  const comments = [];
  for (const row of text.split('\n')) {
    const m = /^- (\S+) \| ([^|]*?) \| (.+)$/.exec(row);
    if (!m) continue;
    const ts = isoSeconds(m[1]);
    comments.push({ id: `h${hash(`${ts}|${m[2]}|${m[3]}`, 12)}`, ts, actor: m[2].trim(), body: m[3].trim() });
  }
  return { title, comments };
}

const PARSERS = { '.json': parseJson, '.md': parseMarkdown };

/* ------------------------------------------------------------------ reading the folder */

/** The id of a document from its path inside the folder: safe for a file name, stable, and different for two different paths. */
function documentId(relative, taken) {
  const stem = relative.slice(0, relative.length - path.extname(relative).length).split(path.sep).join('__');
  const cleaned = stem.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '');
  const base = SAFE_NAME.test(cleaned) ? cleaned : `doc-${hash(relative, 8)}`;
  return taken.has(base) ? `${base}-${hash(relative, 6)}` : base;
}

/**
 * Reads every supported file of the export folder. Returns the documents and a count of what was left out, with the reason. Throws when the folder
 * does not exist or is not a folder, and when it holds more than MAX_FILES files (the run stops instead of guessing).
 */
export function readExport(dir) {
  const top = realpathSync(dir);
  if (!lstatSync(top).isDirectory()) throw new Error(`${dir} is not a folder`);
  const skipped = { symlink: 0, tooBig: 0, unsupported: 0, unreadable: 0, noTime: 0, empty: 0, tooDeep: 0 };
  const problems = [];
  const docs = new Map();
  let files = 0;
  const walk = (current, depth) => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(current, entry.name);
      const info = lstatSync(p);
      if (info.isSymbolicLink()) {
        skipped.symlink++;
        continue;
      }
      if (info.isDirectory()) {
        if (depth < MAX_DEPTH) walk(p, depth + 1);
        else skipped.tooDeep++; // plan-exempt — plans/261124-source-adapters/plan.md: a folder that is not entered is counted like every other thing left out
        continue;
      }
      if (!info.isFile()) continue;
      const parse = PARSERS[path.extname(entry.name).toLowerCase()];
      if (!parse) {
        skipped.unsupported++;
        continue;
      }
      if (++files > MAX_FILES) throw new Error(`more than ${MAX_FILES} files in ${dir}: refusing to guess; export a smaller folder`);
      if (info.size > MAX_BYTES) {
        skipped.tooBig++;
        problems.push(`${path.relative(top, p)}: larger than ${MAX_BYTES} bytes`);
        continue;
      }
      try {
        const relative = path.relative(top, p);
        const parsed = parse(readFileSync(p, 'utf8'));
        const usable = parsed.comments.filter((c) => {
          if (!c.body) skipped.empty++;
          else if (!c.ts) skipped.noTime++;
          return c.body && c.ts;
        });
        docs.set(documentId(relative, docs), { relative, title: parsed.title || path.basename(entry.name, path.extname(entry.name)), comments: usable });
      } catch (err) {
        skipped.unreadable++;
        problems.push(`${path.relative(top, p)}: ${String(err.message).slice(0, 120)}`);
      }
    }
  };
  walk(top, 0);
  const byId = new Map();
  for (const [id, doc] of docs) byId.set(id, doc);
  return { docs: byId, files, skipped, problems };
}

/** The named steps a person sees before the folder is switched on: `[{ step, ok, fix? }]`. */
export function checkFolder(dir) {
  const steps = [];
  let read;
  try {
    read = readExport(dir);
    steps.push({ step: 'the folder exists and is a folder', ok: true });
  } catch (err) {
    steps.push({ step: 'the folder exists and is a folder', ok: false, fix: `${err.message}. Give the path of the folder that holds the export.` });
    return steps;
  }
  steps.push({ step: 'it holds files MG can read (.json or .md)', ok: read.docs.size > 0, fix: read.docs.size ? undefined : 'export the comments as .json (Google Drive comments.list) or .md (one "- time | name | text" line each)' });
  const comments = [...read.docs.values()].reduce((n, d) => n + d.comments.length, 0);
  steps.push({ step: 'at least one comment with a text and a time', ok: comments > 0, fix: comments ? undefined : `${read.skipped.noTime} comment(s) without a time, ${read.skipped.empty} without text: check the field names (createdTime, content)` });
  steps.push({ step: `nothing left out silently (${read.skipped.symlink} link(s) not followed, ${read.skipped.unreadable} unreadable, ${read.skipped.tooBig} too large, ${read.skipped.tooDeep} folder(s) too deep)`, ok: read.skipped.unreadable === 0 && read.skipped.tooBig === 0 && read.skipped.tooDeep === 0, fix: read.problems[0] ?? (read.skipped.tooDeep ? `${read.skipped.tooDeep} folder(s) lie deeper than ${MAX_DEPTH} levels: move them closer to the top of the export` : undefined) }); // plan-exempt — plans/261124-source-adapters/plan.md: layered review round 3
  return steps;
}

/** Role `comments` of the `folder` row, found by `callRole`: `ctx` is what `syncFolder` takes (root, scope, dir, dryRun). */
export const sync = (ctx) => syncFolder(ctx); // plan-exempt — plans/261124-source-adapters/plan.md: layered review ADR sections 1 and 2

/** `~/exports` as a person types it in a settings file, as a real path. */
export const expandHome = (p) => (String(p).startsWith('~/') ? path.join(homedir(), String(p).slice(2)) : String(p));

/** The check of a connection of this source (see connections.mjs): the folder named in its settings. */
export const check = (conn) => checkFolder(expandHome(conn.settings.path));

/* ------------------------------------------------------------------ one history file */

function parseExisting(text) {
  const rows = text.split('\n');
  const t = rows.indexOf(HEADING);
  return { timeline: t === -1 ? [] : rows.slice(t + 1).filter((l) => l.startsWith('- ')), retention: readRetention(text) };
}

/** Merges the comments of a document into its history file. Lines already there are kept verbatim; a comment is added once, whatever the number of runs. */
export function mergeDocument({ key, scope, doc, existing, now }) {
  const prev = existing ? parseExisting(existing) : { timeline: [], retention: { foldedUntil: '', summary: null, deletedAt: '' } };
  const known = new Set(prev.timeline.map(parseLine).filter(Boolean).map((l) => l.token));
  const horizon = prev.retention.foldedUntil;
  const fresh = doc.comments.map((c) => line(c.ts, c.id, 'comment', c.actor, c.body)).filter((l) => !known.has(l.token) && !(horizon && l.ts <= horizon));
  // plan-exempt — plans/261124-source-adapters/plan.md: layered review fix. The title is scanned WHOLE and clipped after: a token cut in half by the clip no longer matches its pattern.
  const wholeTitle = stripBlobs(doc.title ?? '');
  const cleanTitle = redactLine(wholeTitle);
  const title = cleanTitle !== wholeTitle ? cleanTitle : clip(wholeTitle, 200);
  const titleChanged = existing ? !existing.includes(`# ${key} ${title}\n`) : true;
  if (existing && !fresh.length && !titleChanged) return { changed: false, added: 0 };
  const all = [...prev.timeline, ...fresh.map((l) => l.text)].sort((a, b) => byTsToken(parseLine(a), parseLine(b)));
  const content =
    `---\n` +
    `notice: ${JSON.stringify(NOTICE)}\n` +
    `key: ${key}\n` +
    `status: derived\n` +
    `source: folder\n` +
    `kind: document\n` +
    `scope: ${scope}\n` +
    `indexed_at: ${JSON.stringify(now.toISOString())}\n` +
    `${retentionFrontmatter(prev.retention).map((l) => `${l}\n`).join('')}` +
    `---\n\n` +
    `# ${key} ${title}\n\n` +
    `${summarySection(prev.retention.summary)}` +
    `${HEADING}\n\n${all.join('\n')}\n`;
  return { changed: true, added: fresh.length, content };
}

/**
 * Reads the export folder of one scope and writes its history files. Only the machine that wrote the first file may write the next ones (the
 * same rule as the other timelines). With `dryRun` nothing is written.
 */
export function syncFolder({ root, scope, dir, dryRun = false, now = new Date(), host = hostname() }) {
  if (!SCOPE_RE.test(scope)) throw new Error(`invalid scope "${scope}": use lower-case letters, digits, dot, dash or underscore, for example drive-comments`);
  const state = readFolderState(root);
  if (state.fetcher && state.fetcher !== host) {
    throw new Error(`this timeline is written only by its fetcher machine "${state.fetcher}", not "${host}". Pull its files with git instead of syncing here.`);
  }
  const { docs, files, skipped, problems } = readExport(dir);
  const row = { files, documents: docs.size, comments: 0, written: 0, unchanged: 0, skipped, problems };
  for (const [id, doc] of docs) {
    const file = path.join(folderDir(root), scope, `${id}.md`);
    const result = mergeDocument({ key: `folder:${scope}/${id}`, scope, doc, existing: existsSync(file) ? readFileSync(file, 'utf8') : null, now });
    row.comments += result.added;
    if (!result.changed) {
      row.unchanged++;
      continue;
    }
    row.written++;
    if (!dryRun) atomicWrite(file, result.content);
  }
  if (!dryRun) atomicWrite(statePath(root), `${JSON.stringify({ fetcher: host, scopes: { ...state.scopes, [scope]: { last_sync_at: now.toISOString() } } }, null, 2)}\n`);
  return row;
}
