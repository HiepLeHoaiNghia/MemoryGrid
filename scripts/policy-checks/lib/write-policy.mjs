// plan: plans/ms-261117-gov-write-gate/plan.md (Phase 3, approved: APPROVE: build ms-261117-gov-write-gate)
// living-docs-exempt — policy-checks shared lib, not a docs/features doc.
//
// checkWrite(): the single verdict on "may this content be written to this path". The memory server and the Write/Edit hook both ask
// it (owner decisions GOV-WHERE, GOV-SOURCE, GOV-STRICT, 2026-11-17, issue #372), so a rule changed here changes both.
//
// Fail-closed, with no way to switch it off and no escape marker: if the path is suspect, the content cannot be decoded, the scanner
// throws or the scanner finds anything, the answer is { allow: false }. A denial is appended to the audit log; a denial whose audit
// line cannot be written is still a denial. Nothing returned or logged ever contains a secret (see secret-scan.mjs).

import fs from 'node:fs';
import path from 'node:path';
import { scanText } from './secret-scan.mjs';

/** The folders the memory server may write into: the one list for capture, knowledge-graph notes, knowledge notes and lessons. */
export const SERVER_WRITE_DIRS = ['captures', 'kg', 'knowledge', 'learning']; // plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C6): knowledge_create and learned_add write here

export const POLICY_ID = 'write-secret-gate';

/** Real path of the deepest ancestor of `abs` that exists, then the rest appended: so a symlink anywhere on the way is resolved. */
function resolveThroughSymlinks(abs) {
  let probe = abs;
  const tail = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    tail.unshift(path.basename(probe));
    probe = parent;
  }
  return path.join(fs.realpathSync(probe), ...tail);
}

/**
 * A vault-relative path that stays inside the vault (and, with `allowedDirs`, inside one of those top-level folders), or a reason.
 * @returns {{ok: true, rel: string, abs: string} | {ok: false, reason: string}}
 */
export function resolveInside(root, rel, allowedDirs = null) {
  if (typeof rel !== 'string' || rel.trim() === '') return { ok: false, reason: 'path must be a non-empty string' };
  if (rel.includes('\0')) return { ok: false, reason: 'path contains a NUL byte' };
  const posix = rel.replaceAll('\\', '/');
  if (posix.startsWith('/') || /^[A-Za-z]:/.test(posix)) return { ok: false, reason: 'path must be relative to the vault' };
  const normalized = path.posix.normalize(posix);
  if (normalized === '..' || normalized.startsWith('../')) return { ok: false, reason: 'path leaves the vault' };
  const top = normalized.split('/')[0];
  if (allowedDirs && !allowedDirs.includes(top)) return { ok: false, reason: `path is outside the allowed folders (${allowedDirs.join(', ')})` };
  const rootReal = fs.realpathSync(root);
  const abs = resolveThroughSymlinks(path.resolve(root, normalized));
  if (abs !== rootReal && !abs.startsWith(rootReal + path.sep)) return { ok: false, reason: 'path resolves outside the vault (a symlink?)' };
  return { ok: true, rel: normalized, abs };
}

function decode(content) {
  if (typeof content === 'string') return content;
  if (content instanceof Uint8Array) return new TextDecoder('utf-8', { fatal: true }).decode(content); // throws on invalid UTF-8
  throw new TypeError(`content must be a string or bytes, got ${content === null ? 'null' : typeof content}`);
}

function audit(auditFile, entry) {
  if (!auditFile) return null;
  try {
    fs.mkdirSync(path.dirname(auditFile), { recursive: true });
    fs.appendFileSync(auditFile, `${JSON.stringify(entry)}\n`);
    return null;
  } catch (e) {
    return String(e?.message || e);
  }
}

/**
 * @param {object} a
 * @param {string} a.root          vault root
 * @param {string} a.path          path of the write, relative to the vault
 * @param {string|Uint8Array} a.content
 * @param {string[]|null} [a.allowedDirs]  top-level folders that may be written; null means any folder of the vault
 * @param {string} [a.source]      'server' or 'hook', recorded in the audit line
 * @param {string} [a.auditFile]   JSON-lines file to append a denial to
 * @param {boolean} [a.confineToVault]  true (default): the path must stay inside the vault root; false: judge the content only
 * @param {(text: string) => {findings: object[]}} [a.scan]  the scanner; tests replace it. By default the memory server's own writes (source 'server') use the strict scan (secret-scan.mjs: also a database URL with a password, an unquoted credential line, a Bearer header) and the hook (source 'hook') the default one
 * @returns {{allow: true} | {allow: false, reason: string, rule: string, findings: object[], auditError?: string}}
 */
export function checkWrite({ root, path: rel, content, allowedDirs = null, confineToVault = true, source = 'server', auditFile, scan = null, now = () => new Date() }) {
  const deny = (rule, reason, findings = [], action = 'block') => {
    const auditError = audit(auditFile, {
      ts: now().toISOString(),
      policy: POLICY_ID,
      action,
      eventKey: `write:${source}`,
      source,
      rule,
      path: typeof rel === 'string' ? rel.slice(0, 300) : null,
      findings,
      reason,
    });
    return { allow: false, reason, rule, findings, ...(auditError ? { auditError } : {}) };
  };
  try {
    // The memory server confines writes to the vault. The hook sees writes to any repo, so it passes confineToVault: false and only
    // the content is judged; the same scanner and the same audit line apply.
    if (confineToVault) {
      const where = resolveInside(root, rel, allowedDirs);
      if (!where.ok) return deny('path-not-allowed', where.reason);
    }
    let text;
    try {
      text = decode(content);
    } catch (e) {
      return deny('content-not-decodable', `content cannot be scanned: ${e?.message || e}`);
    }
    const { findings } = (scan ?? ((t) => scanText(t, { strict: source === 'server' })))(text);
    if (findings.length) {
      const rules = [...new Set(findings.map((f) => f.rule))].join(', ');
      return deny('secret-detected', `content looks like a secret (${rules}); first at line ${findings[0].line}. Nothing was written.`, findings);
    }
    return { allow: true };
  } catch (e) {
    // The scanner threw, the vault root is unreadable, anything unexpected: "could not check" is a denial.
    return deny('gate-error', `the write gate could not check this write: ${e?.message || e}`, [], 'error');
  }
}
