// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 17, threshold T25); living-docs-exempt — see the plan
// `mg memory import <folder>`: copy the markdown and text files of a folder (an export of another notes app, a folder of old notes) into the vault.
//   - A preview unless `apply`: nothing is written, and the source folder is never changed.
//   - Only .md, .markdown and .txt files that are UTF-8 text of at most 1 MB; the others are listed with the reason they were left out. A .txt or .markdown file becomes .md.
//   - Hidden files and folders are left out, and a link is not followed (a link inside an export can point anywhere on the disk).
//   - Every file goes through the same write gate as every other note (the secret scan, the path confined to the vault). A file that looks like a secret is not copied;
//     the report names the rule and the line, never the text.
//   - A file is never overwritten. When the target name is taken, the copy is named `name-2.md`, `name-3.md`...; when the taken file holds the very same text, the file is
//     "already there" and nothing is written, so running it twice adds nothing.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { checkWrite } from '../policy-checks/lib/write-policy.mjs';

export const MAX_BYTES = 1_000_000;
const AS_MARKDOWN = { '.md': true, '.markdown': true, '.txt': true };
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const posix = (p) => p.split(path.sep).join('/');

/** `imported/<name of the folder>` unless given; a relative folder inside the vault, no `..`, no hidden part, no empty part. */
export function intoOf(source, into) {
  const rel = into === undefined || into === '' ? `imported/${path.basename(path.resolve(source))}` : String(into);
  const parts = rel.split('/');
  if (path.isAbsolute(rel) || rel.includes('\\') || parts.some((p) => p === '' || p.startsWith('.') || /[\x00-\x1f]/.test(p))) {
    throw new Error(`--into must be a folder inside the vault, written like notes/imported (no "..", no hidden folder, not absolute): "${rel}"`);
  }
  return parts.join('/');
}

function realOrThrow(p, what) {
  try {
    return fs.realpathSync(p);
  } catch {
    throw new Error(`${what} does not exist: ${p}`);
  }
}

const inside = (child, parent) => child === parent || child.startsWith(parent + path.sep);

/** Every file under `dir`, sorted, as { rel, abs, skip? } where skip is a reason. Links and hidden entries are reported, not followed. */
function walk(dir, base, out) {
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    const rel = posix(path.relative(base, abs));
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink()) out.push({ rel, abs, skip: 'a link is not followed' });
    else if (name.startsWith('.')) out.push({ rel, abs, skip: st.isDirectory() ? 'hidden folder' : 'hidden file' });
    else if (st.isDirectory()) walk(abs, base, out);
    else if (st.isFile()) out.push({ rel, abs, size: st.size });
    else out.push({ rel, abs, skip: 'not a regular file' });
  }
  return out;
}

/**
 * @returns {{ source: string, vault: string, into: string, apply: boolean, counts: { copy: number, already: number, skipped: number }, files: { path: string, status: 'copy'|'already'|'skip', target?: string, reason?: string }[] }}
 */
export function importFolder({ source, vault, into, apply = false, auditFile } = {}) {
  if (!source) throw new Error('give the folder to import from');
  const src = realOrThrow(path.resolve(source), 'the folder to import');
  if (!fs.statSync(src).isDirectory()) throw new Error(`not a folder: ${src}`);
  const root = realOrThrow(path.resolve(vault), 'the vault');
  if (inside(src, root)) throw new Error(`the folder is inside the vault already: ${src}`);
  if (inside(root, src)) throw new Error(`the folder holds the vault (${root}): choose the folder of the files to import, not one above the vault`);
  const target = intoOf(src, into);
  const allowedDirs = [target.split('/')[0]];

  const files = [];
  const planned = new Map(); // target path -> sha of the text planned for it (a preview writes nothing, so two files of one run could take one name)
  const counts = { copy: 0, already: 0, skipped: 0 };
  const skip = (rel, reason) => { counts.skipped += 1; files.push({ path: rel, status: 'skip', reason }); };

  for (const f of walk(src, src, [])) {
    if (f.skip) { skip(f.rel, f.skip); continue; }
    const ext = path.extname(f.rel).toLowerCase();
    if (!AS_MARKDOWN[ext]) { skip(f.rel, `not a markdown or text file (${ext || 'no extension'})`); continue; }
    if (f.size > MAX_BYTES) { skip(f.rel, `too large (${f.size} bytes; the limit is ${MAX_BYTES})`); continue; }
    const buf = fs.readFileSync(f.abs);
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      skip(f.rel, 'not UTF-8 text');
      continue;
    }
    if (text.includes('\0')) { skip(f.rel, 'not text (it holds a zero byte)'); continue; }
    const stem = f.rel.slice(0, f.rel.length - ext.length);
    const digest = sha(buf);
    let chosen = null;
    let already = false;
    let blocked = null;
    for (let n = 1; n < 10000 && !chosen && !already; n++) {
      const rel = `${target}/${n === 1 ? stem : `${stem}-${n}`}.md`;
      if (n === 1) { // the same text goes through the same gate whatever name it ends up with: one check
        const verdict = checkWrite({ root, path: rel, content: text, allowedDirs, source: 'import', auditFile });
        if (!verdict.allow) { blocked = verdict; break; }
      }
      const abs = path.join(root, rel);
      const taken = fs.existsSync(abs) ? sha(fs.readFileSync(abs)) : planned.get(rel);
      if (taken === undefined) chosen = rel;
      else if (taken === digest) already = rel;
    }
    if (blocked) { skip(f.rel, blocked.rule === 'secret-detected' ? blocked.reason.replace(/ Nothing was written\.$/, '') : `the write gate refused it (${blocked.rule})`); continue; }
    if (already) { counts.already += 1; files.push({ path: f.rel, status: 'already', target: already }); continue; }
    if (!chosen) { skip(f.rel, 'no free name found'); continue; }
    planned.set(chosen, digest);
    counts.copy += 1;
    files.push({ path: f.rel, status: 'copy', target: chosen });
    if (apply) {
      const abs = path.join(root, chosen);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, buf, { flag: 'wx' }); // wx: never over an existing file
    }
  }
  return { source: src, vault: root, into: target, apply, counts, files };
}

/** The lines `mg memory import` prints without --json. */
export function importLines(r) {
  const head = r.apply
    ? `${r.counts.copy} file(s) copied into ${r.into}/ (${r.counts.already} already there, ${r.counts.skipped} left out)`
    : `preview: ${r.counts.copy} file(s) would be copied into ${r.into}/ (${r.counts.already} already there, ${r.counts.skipped} left out); nothing was written, add --apply to copy`;
  const lines = [head];
  for (const f of r.files) {
    if (f.status === 'copy') lines.push(`  ${r.apply ? 'copied' : 'would copy'}  ${f.path} -> ${f.target}`);
    else if (f.status === 'already') lines.push(`  already there  ${f.path} -> ${f.target}`);
    else lines.push(`  left out  ${f.path}: ${f.reason}`);
  }
  return lines;
}
