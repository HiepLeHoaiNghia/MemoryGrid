// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, A2): the shared HTTP service asks for a token by default.
// living-docs-exempt — module of scripts/memory-core, behaviour described in docs/memory-contract.md and the plan above.
//
// The HTTP service listens on 127.0.0.1 only, but any program of any user on the machine can reach 127.0.0.1: without a secret it lets them
// read every note and write into the vault (read in the code 2026-12-01; not tried with a second account). So the service wants
// `Authorization: Bearer <token>` on /mcp. /health stays open: it holds no note and no secret, and an installer needs it to see the service is up.
//
// Where the token comes from, in this order:
//   MG_MEMORY_AUTH=off          no token (a person who runs the service for themselves on a machine they alone use, or a client that cannot send one yet)
//   MG_MEMORY_TOKEN             the token itself (a container or CI that injects secrets)
//   <config>/memorygrid/memory-token   one line, owner-only file; ${XDG_CONFIG_HOME:-~/.config}; MG_MEMORY_TOKEN_FILE overrides the path
//   (none of these)             the service makes a random token and writes that file with mode 0600
// A client reads the same sources (`clientAuthHeaders`) so a hook or a script on the same account needs no setup.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function tokenFilePath(env = process.env, home = os.homedir()) {
  if (env.MG_MEMORY_TOKEN_FILE) return env.MG_MEMORY_TOKEN_FILE;
  const base = env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(base, 'memorygrid', 'memory-token');
}

const readToken = (file) => {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
};

/**
 * What the service runs with. Never logs or returns the token for display: `source` and `path` say where it lives.
 * @returns {{ token: string | null, source: 'off' | 'env' | 'file' | 'created', path?: string }}
 */
export function resolveToken(env = process.env, { home = os.homedir() } = {}) {
  if (String(env.MG_MEMORY_AUTH || '').toLowerCase() === 'off') return { token: null, source: 'off' };
  if (env.MG_MEMORY_TOKEN && env.MG_MEMORY_TOKEN.trim()) return { token: env.MG_MEMORY_TOKEN.trim(), source: 'env' };
  const file = tokenFilePath(env, home);
  const existing = readToken(file);
  if (existing) return { token: existing, source: 'file', path: file };
  const token = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // `wx`: if two services start at once, one writes and the other reads what the first wrote, so both agree on one token.
  try {
    fs.writeFileSync(file, `${token}\n`, { mode: 0o600, flag: 'wx' });
    return { token, source: 'created', path: file };
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const raced = readToken(file);
    if (!raced) throw new Error(`the token file ${file} exists but is empty`);
    return { token: raced, source: 'file', path: file };
  }
}

/** True when an Authorization header carries exactly this token. Compared as digests so the time taken does not tell how much matched. */
export function bearerOk(header, token) {
  if (typeof header !== 'string' || !token) return false;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!m) return false;
  const a = crypto.createHash('sha256').update(m[1]).digest();
  const b = crypto.createHash('sha256').update(token).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Headers a client on the same account adds to a request to the service: the token from MG_MEMORY_TOKEN or the token file, or nothing when
 * MG_MEMORY_AUTH=off or no token exists yet (the service has never run). Reads only; never creates the file.
 */
export function clientAuthHeaders(env = process.env, { home = os.homedir() } = {}) {
  if (String(env.MG_MEMORY_AUTH || '').toLowerCase() === 'off') return {};
  const token = (env.MG_MEMORY_TOKEN && env.MG_MEMORY_TOKEN.trim()) || readToken(tokenFilePath(env, home));
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * What a person (not a request) needs to connect an agent: the token and where it is kept. Reads only; never creates the file.
 * @returns {{ off: boolean, token: string | null, file: string, source: 'env' | 'file' | 'none' }}
 */
export function clientToken(env = process.env, { home = os.homedir() } = {}) {
  const file = tokenFilePath(env, home);
  if (String(env.MG_MEMORY_AUTH || '').toLowerCase() === 'off') return { off: true, token: null, file, source: 'none' };
  if (env.MG_MEMORY_TOKEN && env.MG_MEMORY_TOKEN.trim()) return { off: false, token: env.MG_MEMORY_TOKEN.trim(), file, source: 'env' };
  const token = readToken(file);
  return { off: false, token: token || null, file, source: token ? 'file' : 'none' };
}
