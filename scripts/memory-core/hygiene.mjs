// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 8, threshold T12). living-docs-exempt — see the plan.
//
// `mg memory hygiene`: what is wrong with the notes of an ordinary vault, from the files alone: no model, no key, no network, nothing written.
// Measured before this existed (plans/ms-261204-engine-app/reports/phase8-evidence.md): the old audit looked only at knowledge/, plans/ and docs/decisions/,
// skipped every note without frontmatter, and had no check for a broken link or a duplicate. On 50 plain notes it scanned 0 files.
//
// Default rules ("an ordinary vault"): broken links, exact duplicates, notes not modified for `stale_days` (the file's modification date).
// A note needs no frontmatter and no folder name. The rules are set per vault in `<vault>/.mg-hygiene.yaml`; `profile: memorygrid` hands the work to the
// private repository's own audit (frontmatter status, retired tools), which is not part of the engine.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const RULES_FILE = '.mg-hygiene.yaml';
// similarity 0.35: chosen from the gap measured on the T12b test vault (paraphrases of one topic: 0.40 to 0.57; notes of different topics on one shared stock of words: below 0.25); the first value, 0.5, found only 3 of 4 topics.
export const DEFAULT_RULES = { profile: 'default', stale_days: 180, broken_links: true, duplicates: true, similarity: 0.35, ignore: [] };
const PROFILES = { default: true, memorygrid: true };
const MAX_BYTES = 2 * 1024 * 1024;
const MIN_DUPLICATE_CHARS = 40;
const DAY_MS = 86_400_000;

const bool = (key, v) => {
  if (v === 'true') return true;
  if (v === 'false') return false;
  throw new Error(`${RULES_FILE}: ${key} must be true or false, not "${v}"`);
};

/** The rules of a vault: the defaults, then what `<root>/.mg-hygiene.yaml` says. A key it does not know is an error, so a typo does not silently switch a check off. */
export function loadRules(root) {
  const rules = { ...DEFAULT_RULES, ignore: [] };
  const file = path.join(root, RULES_FILE);
  if (!fs.existsSync(file)) return rules;
  let listKey = null;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trimEnd();
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const item = /^\s+-\s+(.+)$/.exec(line);
    if (item) {
      if (listKey !== 'ignore') throw new Error(`${RULES_FILE}: a list item with no list key above it: "${line.trim()}"`);
      rules.ignore.push(item[1].trim().replace(/^["']|["']$/g, '').replace(/\/+$/, ''));
      continue;
    }
    const kv = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (!kv) throw new Error(`${RULES_FILE}: cannot read the line "${line.trim()}"`);
    const [, key, value] = kv;
    listKey = null;
    if (key === 'profile') {
      if (!PROFILES[value]) throw new Error(`${RULES_FILE}: profile must be one of ${Object.keys(PROFILES).join(', ')}, not "${value}"`);
      rules.profile = value;
    } else if (key === 'stale_days') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1) throw new Error(`${RULES_FILE}: stale_days must be a whole number of days, 1 or more, not "${value}"`);
      rules.stale_days = n;
    } else if (key === 'broken_links' || key === 'duplicates') {
      rules[key] = bool(key, value);
    } else if (key === 'similarity') {
      const n = Number(value);
      if (!(n > 0 && n <= 1)) throw new Error(`${RULES_FILE}: similarity must be a number above 0 and up to 1, not "${value}"`);
      rules.similarity = n;
    } else if (key === 'ignore') {
      listKey = 'ignore';
      if (value) throw new Error(`${RULES_FILE}: ignore is a list: put each folder on its own "- folder" line`);
    } else {
      throw new Error(`${RULES_FILE}: unknown key "${key}" (known: ${Object.keys(DEFAULT_RULES).join(', ')})`);
    }
  }
  return rules;
}

/** Every .md file of the vault below `root`, sorted, skipping hidden folders, node_modules, symbolic links and the `ignore` folders. */
export function walk(root, ignore) {
  const out = [];
  const skipped = (rel) => ignore.some((p) => rel === p || rel.startsWith(`${p}/`));
  (function visit(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isSymbolicLink() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (skipped(rel)) continue;
      if (e.isDirectory()) visit(abs);
      else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) out.push({ abs, rel });
    }
  })(root);
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

/** The text with fenced and inline code taken out, keeping line numbers, so an example link in a code block is not reported. */
function withoutCode(text) {
  let fenced = false;
  return text.split('\n').map((line) => {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return ''; }
    return fenced ? '' : line.replace(/`[^`]*`/g, '');
  });
}

const stem = (rel) => path.posix.basename(rel).replace(/\.md$/i, '').toLowerCase();

/** The files of the vault that are not notes (images, PDFs, canvases), by lower-case file name, the first in path order. Hidden folders and node_modules are not entered. */
function attachmentsByName(root) {
  const out = new Map();
  (function visit(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isSymbolicLink() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) visit(abs);
      else if (e.isFile() && !/\.md$/i.test(e.name) && !out.has(e.name.toLowerCase())) out.set(e.name.toLowerCase(), path.relative(root, abs).split(path.sep).join('/'));
    }
  })(root);
  return out;
}

/**
 * Every link of the notes with where it points: `{ path, line, link, target }`, `target` being the vault-relative path it resolves to, or null when it points nowhere.
 * A [[wikilink]] is looked up by file name (the first note of that name); a markdown link by its address. Links in code are not read.
 */
export function linksOf(files, root, bodies) {
  const byStem = {};
  for (const f of files) byStem[stem(f.rel)] ??= f.rel;
  const found = [];
  let attachments = null; // read only when a link needs it
  for (const f of files) {
    withoutCode(bodies[f.rel]).forEach((line, i) => {
      for (const m of line.matchAll(/\[\[([^\]\n]+?)\]\]/g)) {
        const target = m[1].split('|')[0].split('#')[0].trim();
        if (!target) continue;
        const name = path.posix.basename(target).replace(/\.md$/i, '').toLowerCase();
        let hit = byStem[name] ?? null;
        if (hit === null && /\.[A-Za-z0-9]{1,8}$/.test(target)) { // `![[diagram.png]]`, `[[Board.canvas]]`: a file that is not a note, by the path as written or else by its name anywhere in the vault (what Obsidian does)
          const direct = path.join(root, target);
          if (direct.startsWith(root + path.sep) && fs.existsSync(direct) && fs.statSync(direct).isFile()) hit = target;
          else hit = (attachments ??= attachmentsByName(root)).get(path.posix.basename(target).toLowerCase()) ?? null;
        }
        found.push({ path: f.rel, line: i + 1, link: `[[${m[1]}]]`, target: hit });
      }
      for (const m of line.matchAll(/(?<!!)\[[^\]\n]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
        const href = m[1].replace(/^<|>$/g, '');
        if (/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(href)) continue;
        let target = href.split('#')[0].split('?')[0];
        if (!target) continue;
        try { target = decodeURIComponent(target); } catch { /* an address that is not valid percent-encoding is looked up as written */ }
        const abs = target.startsWith('/') ? path.join(root, target) : path.resolve(path.dirname(f.abs), target);
        const there = abs.startsWith(root) && fs.existsSync(abs);
        found.push({ path: f.rel, line: i + 1, link: href, target: there ? path.relative(root, abs).split(path.sep).join('/') : null });
      }
    });
  }
  return found;
}

function brokenLinks(files, root, bodies) {
  return linksOf(files, root, bodies).filter((l) => l.target === null).map(({ path: p, line, link }) => ({ path: p, line, link }));
}

function duplicates(files, bodies) {
  const groups = {};
  for (const f of files) {
    const body = bodies[f.rel].replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
    if (body.length < MIN_DUPLICATE_CHARS) continue;
    const key = crypto.createHash('sha1').update(body).digest('hex');
    (groups[key] ??= []).push(f.rel);
  }
  return Object.values(groups).filter((g) => g.length > 1).sort((a, b) => a[0].localeCompare(b[0])).map((paths) => ({ paths }));
}

/** The notes of a vault with their text, and the ones that could not be read (too large, or an error). */
export function readNotes(files) {
  const bodies = {};
  const unread = [];
  for (const f of files) {
    try {
      if (fs.statSync(f.abs).size > MAX_BYTES) { unread.push({ path: f.rel, reason: `larger than ${MAX_BYTES} bytes` }); continue; }
      bodies[f.rel] = fs.readFileSync(f.abs, 'utf8');
    } catch (e) {
      unread.push({ path: f.rel, reason: String(e.code || e.message) });
    }
  }
  return { bodies, unread };
}

/**
 * The report of a vault. `now` is a test seam. `profile: 'default'` asks for the ordinary report (broken links, copies, old notes) even for a vault whose `.mg-hygiene.yaml` hands the work to
 * another audit: the care screen draws this shape, the private audit has its own screen. Without it the vault's own rules decide.
 */
export async function runHygiene(root, { now = Date.now(), profile } = {}) {
  root = fs.realpathSync(root);
  const rules = loadRules(root);
  if (profile === 'default') rules.profile = 'default';
  if (rules.profile === 'memorygrid') {
    const audit = path.join(root, 'scripts', 'knowledge-hygiene', 'audit-static.mjs');
    if (!fs.existsSync(audit)) throw new Error(`${RULES_FILE}: profile memorygrid needs scripts/knowledge-hygiene/audit-static.mjs in the vault, which is not there`);
    return { profile: 'memorygrid', ...(await import(pathToFileURL(audit).href)).runStaticAudit(root) };
  }
  const files = walk(root, rules.ignore);
  const { bodies, unread } = readNotes(files);
  const read = files.filter((f) => bodies[f.rel] !== undefined);
  const stale = rules.stale_days
    ? read.map((f) => ({ path: f.rel, modified: fs.statSync(f.abs).mtime.toISOString().slice(0, 10), age_days: Math.floor((now - fs.statSync(f.abs).mtimeMs) / DAY_MS) }))
        .filter((s) => s.age_days > rules.stale_days).sort((a, b) => b.age_days - a.age_days)
    : [];
  const broken = rules.broken_links ? brokenLinks(read, root, bodies) : [];
  const dup = rules.duplicates ? duplicates(read, bodies) : [];
  return {
    profile: 'default',
    audited_at: new Date(now).toISOString(),
    rules: { stale_days: rules.stale_days, broken_links: rules.broken_links, duplicates: rules.duplicates, ignore: rules.ignore },
    scanned: files.length,
    unread,
    counts: { broken_links: broken.length, duplicate_groups: dup.length, extra_copies: dup.reduce((n, g) => n + g.paths.length - 1, 0), stale: stale.length },
    broken_links: broken,
    duplicates: dup,
    stale,
  };
}

/** The report as a person reads it. */
export function hygieneLines(r) {
  if (r.profile === 'memorygrid') return [`profile memorygrid: ${r.total_files_scanned} documents scanned, freshness ${r.freshness_index}%, ${r.stale_count} stale, ${r.dead_dep_count} with a retired tool (use --json for the whole report)`];
  const out = [`scanned ${r.scanned} note(s): ${r.counts.broken_links} broken link(s), ${r.counts.duplicate_groups} duplicate group(s), ${r.counts.stale} not modified for over ${r.rules.stale_days} days`];
  for (const b of r.broken_links) out.push(`  broken link  ${b.path}:${b.line}  ${b.link}`);
  for (const g of r.duplicates) out.push(`  duplicate    ${g.paths.join('  =  ')}`);
  for (const s of r.stale) out.push(`  stale        ${s.path}  (${s.age_days} days, last modified ${s.modified})`);
  for (const u of r.unread) out.push(`  not read     ${u.path}  (${u.reason})`);
  return out;
}
