// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 22, threshold T50); living-docs-exempt — moved from scripts/engine-export/export-engine.mjs unchanged, see scripts/brain/FORMAT.md
// The leak gate: before a folder of files leaves this machine, each file is read as text and checked for a path of the person's home folder, a secret (key, token), and any name on
// their own deny list. It returns the NAME of the rule that fired, never the text that matched. It lives here, not in the engine-export tool, so that the engine (which has no export tool)
// can export a brain preset through the same gate.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanText } from '../policy-checks/lib/secret-scan.mjs';

/** A file larger than this, or one that holds a NUL byte, is not read as text (the gate skips it; callers that must refuse such files say so themselves). */
export const MAX_BYTES = 5_000_000;

/** The person's own deny list: one name per line (lower-cased when read), `#` starts a comment. */
export const DEFAULT_DENY_FILE = path.join(os.homedir(), '.config', 'memorygrid', 'engine-deny-names.txt');

export function readText(abs) {
  const st = fs.lstatSync(abs);
  if (!st.isFile() || st.size > MAX_BYTES) return null;
  const buf = fs.readFileSync(abs);
  return buf.includes(0) ? null : buf.toString('utf8');
}

/** Rules a text breaks: home path, secrets, denied names. Names the rule only, never the matched text. */
export function textRules(text, homeRe, denyNames) {
  const rules = [];
  if (homeRe && homeRe.test(text)) rules.push('home-path');
  for (const f of scanText(text).findings) rules.push(`secret:${f.rule}`);
  const lower = text.toLowerCase();
  if (denyNames.some((n) => lower.includes(n))) rules.push('denied-name');
  return rules;
}
export const homeRegex = (home) => (home ? new RegExp(home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : null);

/** The path with every denied name replaced by `<name>`, so a violation about a path never prints the name it found. */
const maskNames = (rel, denyNames) => denyNames.reduce((s, n) => s.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '<name>'), rel);

/**
 * The leak gate: home path, secrets, denied names in a file body, and denied names in a file path (plans/261216-leak-gate-path, found 2026-12-16: a name put back in a file NAME passed the gate).
 * Returns [{ rel, rule }]; never returns the matched text (a path violation carries the path with the name masked).
 */
export function leakGate(source, files, { home, denyNames }) {
  const homeRe = homeRegex(home);
  const violations = [];
  for (const { rel, from } of files) {
    const lowRel = rel.toLowerCase();
    if (denyNames.some((n) => lowRel.includes(n))) violations.push({ rel: maskNames(rel, denyNames), rule: 'denied-name-in-path' });
    const text = readText(path.join(source, from));
    if (text === null) continue;
    for (const rule of textRules(text, homeRe, denyNames)) violations.push({ rel, rule });
  }
  return violations;
}

/** The same gate for the lines a commit message will carry (source PR titles can hold a private ticket id or a path). */
export function commitMessageGate(lines, { home, denyNames }) {
  return textRules(lines.join('\n'), homeRegex(home), denyNames).map((rule) => ({ rel: 'commit message', rule }));
}

/** The names as the person wrote them (comments and blank lines dropped). */
export function listDenyNames(file) {
  if (!file || !fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

export function loadDenyNames(file) {
  return listDenyNames(file).map((l) => l.toLowerCase());
}

/** Replaces the deny list with these names: at most 200, each one line of at most 200 characters. The file is readable by its owner only. */
export function saveDenyNames(file, names) {
  if (!Array.isArray(names) || names.length > 200) throw new Error('the deny list holds at most 200 names');
  const clean = names.map((n) => (typeof n === 'string' ? n.trim() : ''));
  if (clean.some((n) => !n || n.length > 200 || /[\u0000-\u001f\u007f]/.test(n))) throw new Error('each name must be one line of text, at most 200 characters');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${clean.join('\n')}${clean.length ? '\n' : ''}`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}
