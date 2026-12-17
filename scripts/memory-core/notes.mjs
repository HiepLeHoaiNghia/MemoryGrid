// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C6 and D2): knowledge notes and lessons, one core that the MCP tools and the `mg` commands both call.
// living-docs-exempt — module of scripts/memory-core; documented in docs/memory-contract.md next to the MCP tools.
//
// Why this exists: `mg knowledge` carried a 628-line schema of the owner's private repository (plans, routing, e2e profiles) just to create, verify and age a note, and
// its template and its lesson check were written in Vietnamese. This is the part a vault of anyone's needs: a note with a small frontmatter and a lead summary, a
// check of that shape, a list of notes not touched for N days, and a one-line lesson with a condition. Nothing here knows a language: the structure is the headings
// and keys, and the condition check counts characters and words instead of matching phrases.
//
// Every write goes through the same gate as capture (secret scan, path confined to the vault, refusals logged) and the folders are knowledge/ and learning/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import YAML from 'yaml';
import { checkWrite, SERVER_WRITE_DIRS } from '../policy-checks/lib/write-policy.mjs';
import { isDate, withFileLock } from './tier0/capture-kg.mjs';

export const NOTE_TYPES = ['knowledge', 'convention', 'workflow', 'reference', 'other'];
export const REQUIRED_FRONTMATTER = ['id', 'type', 'status', 'last_updated', 'tags'];
export const DEFAULT_STALE_DAYS = 180;
export const MIN_CONDITION_CHARS = 15;
export const MIN_CONDITION_WORDS = 3;
const MAX_FIELD = 400;
const NAME = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,79}$/u;
const PLACEHOLDER = /^(todo|tbd|n\/a|none|null|\?+|\.{2,}|-+)(\s|:|$)/i;
const DAY_MS = 24 * 60 * 60 * 1000;

const todayOf = (now) => now().toISOString().slice(0, 10);
const oneLine = (name, value, max = MAX_FIELD) => {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${name} must be a non-empty string`);
  if (/[\r\n]/.test(value)) throw new Error(`${name} must be a single line`);
  if (value.length > max) throw new Error(`${name} is longer than ${max} characters`);
  return value.trim();
};

/** A name that is safe as a folder or file name: letters and digits of any language, then dots, dashes and underscores. */
function safeName(what, value) {
  if (typeof value !== 'string' || !NAME.test(value) || value.includes('..')) {
    throw new Error(`${what} "${value}" is not allowed: start with a letter or digit, then letters, digits, dot, dash or underscore (at most 80 characters)`);
  }
  return value;
}

/**
 * Whether a lesson's condition says when the lesson applies, without knowing the language: long enough, several words, not a placeholder, not one word
 * repeated. It cannot tell a good sentence from a vague one in any language; it stops the empty ones.
 */
export function conditionProblem(condition) {
  const c = String(condition ?? '').trim();
  const chars = Array.from(c).length;
  const words = c.split(/\s+/).filter(Boolean);
  if (chars < MIN_CONDITION_CHARS) return `condition is ${chars} character${chars === 1 ? '' : 's'}; write at least ${MIN_CONDITION_CHARS} saying when this lesson applies`;
  if (words.length < MIN_CONDITION_WORDS) return `condition is ${words.length} word${words.length === 1 ? '' : 's'}; write at least ${MIN_CONDITION_WORDS} saying when this lesson applies`;
  if (PLACEHOLDER.test(c)) return 'condition is a placeholder; say the symptom or the situation in which this lesson applies';
  if (new Set(words.map((w) => w.toLowerCase())).size < 2) return 'condition repeats one word; say the symptom or the situation in which this lesson applies';
  return null;
}

/** Frontmatter as an object, or null when the note has none, or `{ error }` when the block is not valid YAML. */
export function readFrontmatter(md) {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  try {
    const parsed = YAML.parse(m[1]);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : { error: 'the frontmatter is not a set of keys' };
  } catch (e) {
    return { error: `the frontmatter is not valid YAML (${String(e.message).split('\n')[0]})` };
  }
}

/** The text between the H1 and the first `##`, with comments removed: the one or two sentences a note opens with. */
export function leadSummary(md) {
  // plan-exempt — plans/261217-codeql-triage/plan.md (Phase 1, T2): comments are taken out until none is left, so one nested in another cannot leave an opener behind.
  let body = md.replace(/^---\r?\n[\s\S]*?\r?\n---/, '');
  for (let before = null; before !== body;) { before = body; body = body.replace(/<!--[\s\S]*?-->/g, ''); }
  const withoutH1 = body.replace(/^#\s+.*$/m, '');
  const firstH2 = withoutH1.search(/^##\s+/m);
  return (firstH2 === -1 ? withoutH1 : withoutH1.slice(0, firstH2)).trim();
}

function skeleton({ slug, type, title, summary, tags, body, today }) {
  const lead = summary ? summary.trim() : '<!-- One or two sentences: what this knowledge is and why it matters. Do not open with raw detail; do not leave it empty. -->';
  const core = body ? body.trim() : '<!-- The main idea or pattern. -->';
  return `---
id: ${slug}
type: ${type}
status: active
last_updated: ${today}
tags: [${tags.map((t) => JSON.stringify(t)).join(', ')}]
source: ""
---

# ${title}

${lead}

## Triggers & Symptoms

<!-- Words a person would use when they do not remember the exact term, so search finds this note:
     - Where you meet it: the situation or environment
     - How you recognise it: an error message, a strange behaviour, or the everyday question -->
- **Where you meet it**:
- **How you recognise it**:

## Core

${core}

## How to apply

<!-- How to use this in practice. -->

## Sources

<!-- Where this comes from: a URL, a file, or "distilled from a session on ${today}". -->
`;
}

/** Write a file in one step so a reader never sees a half-written note. */
function writeAtomic(abs, body, { exclusive = false } = {}) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (exclusive) {
    const fd = fs.openSync(abs, 'wx'); // fails when the note exists: a create never overwrites
    try { fs.writeSync(fd, body); } finally { fs.closeSync(fd); }
    return;
  }
  const tmp = `${abs}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, body, { flag: 'wx' });
  fs.renameSync(tmp, abs);
}

/**
 * @param {{root: string, reindexPaths?: (rels: string[]) => void, auditFile?: string, now?: () => Date}} o
 *   root: the vault folder that notes are written into and read from.
 */
export function createNotes({ root, reindexPaths = () => {}, auditFile, now = () => new Date() }) {
  const rootReal = () => fs.realpathSync(root);
  const gate = (rel, content) => {
    const v = checkWrite({ root, path: rel, content, allowedDirs: SERVER_WRITE_DIRS, source: 'server', auditFile });
    if (!v.allow) throw new Error(`write refused (${v.rule}): ${v.reason}`);
  };

  /** Creates knowledge/<category>/<slug>.md with a frontmatter and the headings; `summary` and `body` fill the lead and the Core section when given. */
  function knowledgeCreate({ category, slug, type = 'knowledge', title, summary, body, tags } = {}) {
    const cat = String(category ?? '').split('/').map((p) => safeName('category', p)).join('/');
    const name = safeName('slug', slug);
    if (!NOTE_TYPES.includes(type)) throw new Error(`type "${type}" is not one of: ${NOTE_TYPES.join(', ')}`);
    const heading = title === undefined || title === '' ? name : oneLine('title', title);
    const tagList = (Array.isArray(tags) && tags.length ? tags : [name]).map((t) => oneLine('tag', String(t), 60));
    const rel = `knowledge/${cat}/${name}.md`;
    const content = skeleton({ slug: name, type, title: heading, summary: summary ? String(summary) : '', tags: tagList, body: body ? String(body) : '', today: todayOf(now) });
    gate(rel, content);
    if (fs.existsSync(path.join(root, rel))) throw new Error(`note already exists: ${rel}`);
    try {
      writeAtomic(path.join(root, rel), content, { exclusive: true });
    } catch (e) {
      if (e.code === 'EEXIST') throw new Error(`note already exists: ${rel}`);
      throw e;
    }
    reindexPaths([rel]);
    return { path: rel, filled: { summary: Boolean(summary), body: Boolean(body) }, next: summary ? 'verify it with knowledge_verify' : 'write the lead summary under the title, fill Triggers & Symptoms, then verify it with knowledge_verify' };
  }

  /** The note a vault-relative path names, read; refuses a path outside the vault or a file that is not markdown. */
  function readNote(rel) {
    if (typeof rel !== 'string' || !rel.toLowerCase().endsWith('.md')) throw new Error('path must be a vault-relative path to a .md note');
    const posix = rel.replaceAll('\\', '/');
    const abs = path.resolve(root, posix);
    const real = fs.existsSync(abs) ? fs.realpathSync(abs) : abs;
    if (posix.startsWith('/') || !(real === rootReal() || real.startsWith(rootReal() + path.sep))) throw new Error('path must stay inside the vault');
    if (!fs.existsSync(abs)) throw new Error(`note not found: ${posix}`);
    return { rel: path.posix.normalize(posix), content: fs.readFileSync(abs, 'utf8') };
  }

  /** Checks the shape of a note, never its depth: the keys, the type, the date, the lead summary. Writes nothing. */
  function knowledgeVerify({ path: rel } = {}) {
    const { rel: where, content } = readNote(rel);
    const missing = [];
    const fm = readFrontmatter(content);
    if (!fm) missing.push('frontmatter: no --- block at the top');
    else if (fm.error) missing.push(`frontmatter: ${fm.error}`);
    else {
      for (const key of REQUIRED_FRONTMATTER) {
        const v = fm[key];
        if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) missing.push(`frontmatter.${key}: missing or empty`);
      }
      if (fm.type && !NOTE_TYPES.includes(fm.type)) missing.push(`frontmatter.type: "${fm.type}" is not one of ${NOTE_TYPES.join(', ')}`);
      const updated = fm.last_updated instanceof Date ? fm.last_updated.toISOString().slice(0, 10) : fm.last_updated;
      if (updated && !isDate(String(updated))) missing.push('frontmatter.last_updated: not a date written YYYY-MM-DD');
    }
    if (leadSummary(content) === '') missing.push('lead summary: no text between the title and the first ## section (a comment does not count)');
    return { decision: missing.length === 0 ? 'PASS' : 'FAIL', path: where, missing };
  }

  /** Notes under knowledge/ whose last_updated is older than `days`, oldest first. Writes nothing. A note with no usable date is counted, never guessed at. */
  function knowledgeStale({ days = DEFAULT_STALE_DAYS } = {}) {
    const n = Number(days);
    if (!Number.isFinite(n) || n < 0) throw new Error('days must be a number of 0 or more');
    const dir = path.join(root, 'knowledge');
    const stale = [];
    let checked = 0;
    let unusable = 0;
    if (fs.existsSync(dir)) {
      const t = now().getTime();
      for (const entry of fs.readdirSync(dir, { recursive: true })) {
        const rel = String(entry).replaceAll('\\', '/');
        if (!rel.endsWith('.md')) continue;
        const abs = path.join(dir, rel);
        if (!fs.statSync(abs).isFile()) continue;
        checked++;
        const fm = readFrontmatter(fs.readFileSync(abs, 'utf8'));
        const raw = fm && !fm.error ? fm.last_updated : null;
        const day = raw instanceof Date ? raw.toISOString().slice(0, 10) : raw;
        if (!day || !isDate(String(day))) { unusable++; continue; }
        const age = Math.floor((t - Date.parse(`${day}T00:00:00Z`)) / DAY_MS);
        if (age > n) stale.push({ path: `knowledge/${rel}`, age_days: age });
      }
    }
    stale.sort((a, b) => b.age_days - a.age_days || a.path.localeCompare(b.path));
    return { days: n, checked, stale, count: stale.length, missing_or_invalid_last_updated: unusable };
  }

  /** Adds `- date | domain | text | Condition: … | Source: … | Verify: …` as the newest line of learning/learned.md, which is created when it is not there. */
  function learnedAdd({ domain, text, condition, source, verify } = {}) {
    const d = oneLine('domain', domain, 80), t = oneLine('text', text), s = oneLine('source', source), v = oneLine('verify', verify);
    const c = oneLine('condition', condition);
    const problem = conditionProblem(c);
    if (problem) throw new Error(problem);
    const cell = (x) => x.replaceAll('|', '\\|');
    const rel = 'learning/learned.md';
    const bullet = `- ${todayOf(now)} | ${cell(d)} | ${cell(t)} | Condition: ${cell(c)} | Source: ${cell(s)} | Verify: ${cell(v)}`;
    const abs = path.join(root, rel);
    gate(rel, bullet); // the new line only: a secret an older line already holds must not stop every later lesson
    // Two sessions adding a lesson at once would each read the file and write it back, and one line would be lost (measured for facts: 35 of 75 kept).
    withFileLock(abs, () => {
      const raw = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '# Lessons learned\n\nNewest first. One line each: date | domain | text | Condition | Source | Verify.\n\n';
      const lines = raw.split('\n');
      const first = lines.findIndex((l) => /^- \d{4}-\d{2}-\d{2} \|/.test(l));
      writeAtomic(abs, first === -1 ? `${raw.trimEnd()}\n\n${bullet}\n` : [...lines.slice(0, first), bullet, ...lines.slice(first)].join('\n'));
    });
    reindexPaths([rel]);
    return { path: rel, line: bullet };
  }

  return { knowledgeCreate, knowledgeVerify, knowledgeStale, learnedAdd };
}
