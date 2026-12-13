// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 11, threshold T15). living-docs-exempt — see the plan.
//
// Where the API key of the skill eval lives. On macOS: the login Keychain (service `memorygrid-engine-eval`, account = the provider), written through `security -i` so the
// key goes in on stdin and never appears in a process list. Nowhere else: not in a file, not in the vault, not in the report, not in a log. For one run a key can be given
// in the environment (`MG_EVAL_API_KEY`); that is read, never stored. Where there is no Keychain a key cannot be stored, and the message says so.
import { execFileSync } from 'node:child_process';

export const SERVICE = 'memorygrid-engine-eval';
const TIMEOUT_MS = 30_000;
// What a key may contain to be put on a `security -i` line without quoting problems. Real keys (OpenAI, Anthropic, OpenRouter, Groq, ...) fit; anything else is refused, not mangled.
const SAFE_KEY = /^[A-Za-z0-9._~+/=:-]{8,512}$/;
const PROVIDER = /^[a-z0-9-]{1,32}$/;

const service = (env) => env.MG_EVAL_KEYCHAIN_SERVICE || SERVICE;
const hasKeychain = (env) => process.platform === 'darwin' && env.MG_EVAL_KEYSTORE !== 'none';

function check(provider) {
  if (!PROVIDER.test(provider)) throw new Error(`the provider name must be lowercase letters, digits and hyphens: "${provider}"`);
}

/** The key of a provider: the environment first (this run only), then the Keychain; null when there is none. */
export function getKey(provider, { env = process.env, run = execFileSync } = {}) {
  check(provider);
  if (env.MG_EVAL_API_KEY) return { key: env.MG_EVAL_API_KEY, source: 'environment' };
  if (!hasKeychain(env)) return { key: null, source: null };
  try {
    const key = String(run('security', ['find-generic-password', '-s', service(env), '-a', provider, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: TIMEOUT_MS })).trim();
    return key ? { key, source: 'keychain' } : { key: null, source: null };
  } catch (e) {
    // A Keychain that waits for an unlock prompt is not "no key": say so, so nobody enters a second key over a slow one.
    if (e.code === 'ETIMEDOUT' || e.killed) throw new Error(`the macOS Keychain did not answer within ${TIMEOUT_MS / 1000} s (an unlock prompt may be waiting)`);
    return { key: null, source: null };
  }
}

/** Whether a key exists and where from, never the key itself. */
export function keyStatus(provider, opts = {}) {
  const { key, source } = getKey(provider, opts);
  return { stored: key !== null, source };
}

/** Stores a key in the Keychain. The key travels on stdin of `security -i`. */
export function setKey(provider, key, { env = process.env, run = execFileSync } = {}) {
  check(provider);
  if (!hasKeychain(env)) throw new Error('there is no secure place to keep a key on this system; give it for one run in the environment variable MG_EVAL_API_KEY instead');
  if (!SAFE_KEY.test(key)) throw new Error('that does not look like an API key (8 to 512 characters from letters, digits and . _ ~ + / = : -); nothing was stored');
  run('security', ['-i'], { input: `add-generic-password -U -s ${service(env)} -a ${provider} -w ${key}\n`, stdio: ['pipe', 'ignore', 'ignore'], timeout: TIMEOUT_MS });
}

/** Removes the key of a provider from the Keychain; true when there was one. */
export function deleteKey(provider, { env = process.env, run = execFileSync } = {}) {
  check(provider);
  if (!hasKeychain(env)) return false;
  try {
    run('security', ['delete-generic-password', '-s', service(env), '-a', provider], { stdio: 'ignore', timeout: TIMEOUT_MS });
    return true;
  } catch {
    return false;
  }
}

/** The text with the key (as it is, JSON-escaped, URL-encoded) and anything shaped like a key taken out. Used on every string that leaves the process. */
export function scrub(text, key) {
  let out = String(text ?? '');
  for (const form of key ? [key, JSON.stringify(key).slice(1, -1), encodeURIComponent(key)] : []) if (form.length >= 8) out = out.split(form).join('[key removed]');
  return out.replace(/\b(?:sk|pk|rk|gsk|xai)[-_][A-Za-z0-9_-]{8,}/g, '[key removed]').replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [key removed]');
}
