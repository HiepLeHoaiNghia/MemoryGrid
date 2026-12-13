// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// The corpus every backend searches: text files of a vault, taken from `git ls-files` so that ignored
// and generated files are out by construction (the gap that polluted the palace in issue #364). A
// directory that is not a git repository falls back to a plain walk that skips .git and node_modules.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_EXTENSIONS = new Set(['.md', '.mjs', '.cjs', '.js', '.ts', '.tsx', '.yaml', '.yml', '.sh', '.rs', '.json']);

function walk(root) {
  const out = [];
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) stack.push(r);
      else if (e.isFile()) out.push(r);
    }
  }
  return out.sort();
}

export function listFiles(root) {
  try {
    const raw = execFileSync('git', ['-C', root, 'ls-files', '-z'], { maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
    return raw.split('\0').filter(Boolean);
  } catch {
    return walk(root);
  }
}

/** True when `rel` is one of the excluded paths or sits inside an excluded directory. */
export function isExcluded(rel, exclude) {
  return exclude.some((e) => rel === e || rel.startsWith(e.endsWith('/') ? e : `${e}/`));
}

/**
 * Turn absolute or relative paths (a question set, a result file, a directory) into corpus-relative
 * exclusions. A question set that sits inside the corpus would otherwise be found by every system,
 * because it quotes the very questions being asked: measured on the first re-run, where the eval's own
 * result file ranked first for 19 of 19 questions and lowered every backend's score.
 */
export function excludeFromRoot(root, targets) {
  const out = [];
  for (const t of targets.filter(Boolean)) {
    const rel = path.relative(root, path.resolve(root, t)).split(path.sep).join('/');
    if (rel && !rel.startsWith('..')) out.push(rel);
  }
  return out;
}

/**
 * @returns {{path: string, text: string, embedText: string}[]}
 * `embedText` is what a dense backend embeds: the file name plus the first `embedChars` characters.
 */
export function loadCorpus(root, { extensions = DEFAULT_EXTENSIONS, maxBytes = 400_000, excludeSuffixes = ['-verify.json'], embedChars = 1200, exclude = [] } = {}) {
  const docs = [];
  for (const rel of listFiles(root)) {
    if (!extensions.has(path.extname(rel))) continue;
    if (excludeSuffixes.some((s) => rel.endsWith(s))) continue;
    if (isExcluded(rel, exclude)) continue;
    const abs = path.join(root, rel);
    let text;
    try {
      if (fs.statSync(abs).size > maxBytes) continue;
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    docs.push({ path: rel, text, embedText: `${path.basename(rel)}\n${text.slice(0, embedChars)}` });
  }
  return docs;
}
