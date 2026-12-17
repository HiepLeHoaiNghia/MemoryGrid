// plan-exempt — plans/261217-skills-everywhere/plan.md (Phase 1, T3 and T4). living-docs-exempt — see the plan and docs/features/memory/memory-core/feature.md.
//
// `mg skill keep`: store the skills an agent host installed on this machine (`~/.claude/skills` and the like) in the vault, so they are kept, in git if the vault is.
// A skill is text an agent will follow, and the vault may be pushed: nothing is written without `apply`, nothing is overwritten, only regular files are copied,
// and a skill that breaks the specification or holds something that looks like a secret is refused (the answer names the file, never the value).
import fs from 'node:fs';
import path from 'node:path';
import { parseSkill, specProblems } from '../agent-config/scan-stale-skills.mjs';
import { installedSkills } from './skills.mjs';

const PLAIN = /^[a-z0-9][a-z0-9._-]*$/i;
const MAX_FILE = 1_000_000;
const MAX_SKILL = 5_000_000;
const LEFT_OUT = new Set(['.git', 'node_modules']);
/** Shapes of a key or a token. Held as patterns, never as values. */
const SECRET = [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bsk-[A-Za-z0-9_-]{20,}/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /\bAKIA[0-9A-Z]{16}\b/, /\bxox[baprs]-[A-Za-z0-9-]{10,}/];

/** The regular files of a skill folder (relative paths with `/`), and what was left out with the reason. Links are never followed. */
function walk(folder) {
  const files = [];
  const skipped = [];
  const visit = (dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const here = rel ? `${rel}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) { skipped.push(`${here} (a link: not followed)`); continue; }
      if (entry.isDirectory()) {
        if (LEFT_OUT.has(entry.name)) skipped.push(`${here}/ (left out)`);
        else visit(full, here);
        continue;
      }
      if (!entry.isFile()) continue;
      const bytes = fs.statSync(full).size;
      if (bytes > MAX_FILE) { skipped.push(`${here} (over 1 MB)`); continue; }
      files.push({ rel: here, full, bytes });
    }
  };
  visit(folder, '');
  return { files, skipped };
}

function inspect(entry) {
  const base = { name: entry.name, hosts: entry.hosts, from: entry.folder };
  let real;
  try { real = fs.realpathSync(entry.folder); } catch (e) { return { ...base, status: 'refused', reason: `cannot read the folder: ${e.code ?? e.message}`, files: 0, bytes: 0, skipped: [] }; }
  const { files, skipped } = walk(real);
  const bytes = files.reduce((n, f) => n + f.bytes, 0);
  const item = { ...base, status: 'ready', files: files.length, bytes, skipped, warnings: [] };
  const doc = files.find((f) => f.rel === 'SKILL.md');
  if (!doc) return { ...item, status: 'refused', reason: 'no SKILL.md' };
  // plan-exempt — plans/261217-skills-everywhere/plan.md (Phase 1, T4): a skill that breaks the specification is kept and the problems are told; refusing them would refuse most real skills.
  const problems = specProblems(entry.name, parseSkill(fs.readFileSync(doc.full, 'utf8')));
  item.warnings = problems.length ? [`SKILL.md breaks the specification (kept as it is): ${problems.join('; ')}`] : [];
  if (bytes > MAX_SKILL) return { ...item, status: 'refused', reason: `over 5 MB in all (${bytes} bytes)` };
  for (const f of files) {
    const text = fs.readFileSync(f.full, 'latin1');
    if (SECRET.some((re) => re.test(text))) return { ...item, status: 'refused', reason: `holds something that looks like a secret (${f.rel})` };
  }
  return { ...item, _real: real, _files: files };
}

/** Copies into a temporary folder beside the destination, then renames it: a skill is whole or not there. */
function copyInto(dest, item) {
  const tmp = `${dest}.keep-${process.pid}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  try {
    for (const f of item._files) {
      const to = path.join(tmp, ...f.rel.split('/'));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(f.full, to);
    }
    if (fs.existsSync(dest)) throw new Error('already stored');
    fs.renameSync(tmp, dest);
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
}

/**
 * Plan, and with `apply` do, the keeping of installed skills. `names` empty means every installed skill that is not stored yet.
 * @returns {{ applied: boolean, vault: string, folder: string, items: object[], kept: string[] }}
 */
export async function keepSkills({ home, root, vault, names = [], apply = false } = {}) {
  if (!vault) throw new Error('no vault to keep skills in: run `mg memory init --into <folder>` first');
  const installed = installedSkills({ home, root, vault });
  const byName = new Map(installed.map((s) => [s.name, s]));
  for (const n of names) {
    if (!PLAIN.test(n)) throw new Error(`"${n}" is not a plain name`);
    if (!byName.has(n)) throw new Error(`no installed skill named "${n}" that is not stored yet (list them: mg memory skills)`);
  }
  const folder = path.join(vault, 'skills-learned');
  const chosen = names.length ? names.map((n) => byName.get(n)) : installed;
  const items = chosen.map(inspect);
  const kept = [];
  if (apply) {
    for (const item of items) {
      if (item.status !== 'ready') continue;
      fs.mkdirSync(folder, { recursive: true });
      try {
        copyInto(path.join(folder, item.name), item);
        item.status = 'kept';
        kept.push(item.name);
      } catch (e) {
        item.status = 'skipped';
        item.reason = e.message;
      }
    }
  }
  return { applied: apply, vault, folder, items: items.map(({ _real, _files, ...shown }) => shown), kept };
}

/** The result as a person reads it. */
export function keepLines(r) {
  const out = [r.applied ? `kept in ${r.folder}:` : `would keep in ${r.folder} (nothing is written without --apply):`];
  if (!r.items.length) out.push('  nothing to keep: every installed skill is already stored or shipped');
  for (const i of r.items) {
    out.push(`  ${i.status.padEnd(8)} ${i.name}  (${i.files} files, ${i.bytes} bytes; from ${i.hosts.join(', ')})${i.reason ? `  ${i.reason}` : ''}`);
    for (const s of i.skipped ?? []) out.push(`             left out: ${s}`);
    for (const w of i.warnings ?? []) out.push(`             warning: ${w}`);
  }
  return out;
}
