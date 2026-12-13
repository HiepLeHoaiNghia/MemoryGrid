// plan: plans/ms-261117-gov-write-gate/plan.md (Phase 2, approved: APPROVE: build ms-261117-gov-write-gate)
// living-docs-exempt — policy-checks shared lib, not a docs/features doc.
//
// The one secret scanner. The memory server, the Write/Edit hook, the commit-time check and the engine-tree test all call scanText();
// none of them keeps a pattern list of its own (owner decisions GOV-WHERE and GOV-SOURCE, 2026-11-17, issue #372).
//
// Contract:
//  - scanText(text) -> { findings: [{ rule, line, length, preview }] }. `preview` is the first four characters of the match and nothing
//    more, so a finding can be logged, audited and shown without becoming a second copy of the secret.
//  - It never returns the matched text. A non-string input throws: "could not scan" must never look like "clean".
//  - No pattern here depends on context outside the one line it matches.

const PATTERNS = [
  // GitHub: classic and OAuth/app/server/refresh tokens, and fine-grained personal access tokens.
  { rule: 'github-token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}/g },
  { rule: 'github-fine-grained-token', re: /\bgithub_pat_[A-Za-z0-9_]{40,}/g },
  // AWS access key ids (long-term AKIA, temporary ASIA).
  { rule: 'aws-access-key-id', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { rule: 'private-key-block', re: /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/g },
  { rule: 'slack-token', re: /\bxox[abprs]-[0-9A-Za-z-]{10,}/g },
  { rule: 'stripe-live-key', re: /\b[rs]k_live_[0-9A-Za-z]{16,}/g },
  // The same live keys written with a hyphen (sk-live-…, rk-live-…): a form that no other rule matches, because the hyphen breaks the unbroken run of the OpenAI-style rule.
  { rule: 'live-key-hyphenated', re: /\b[rs]k-live-[0-9A-Za-z]{16,}/g },
  // Provider API keys. A plain "sk-" key is one unbroken run of letters and digits; a name such as sk-dde31ef8-… (hex groups joined by
  // hyphens, seen as an api_key_name in reviews/telemetry.jsonl) is not a key and must not block a write.
  { rule: 'openai-style-key', re: /\bsk-[A-Za-z0-9]{32,}/g },
  { rule: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_-]{32,}/g },
  { rule: 'openai-project-key', re: /\bsk-proj-[A-Za-z0-9_-]{32,}/g },
  { rule: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
];

// name = "value" where the name says it is a credential and the value looks random. The credential word must END the name (api_key,
// access_token, authToken, clientSecret, DB_PASSWORD): a name that merely starts with it (tokenizer, secretary) is not one, a real
// false positive found in templates/benchmark-tokens.mjs (tokenizer: 'gpt-tokenizer/…'). Entropy and a placeholder list keep
// documentation and test fixtures ("changeme", "your-token-here", "xxxxxxxx") from being blocked.
const ASSIGNMENT = /\b\w*(?:api[_-]?key|secret|token|password|passwd)s?\b\s*[:=]\s*["']([^"'\s]{20,})["']/gi;
const PLACEHOLDER = /(?:example|sample|placeholder|changeme|change-me|your[-_]|<[^>]+>|\$\{|\{\{|xxxx|\*\*\*\*|0000|1234)/i;
const MIN_ENTROPY = 3.5;

/** Shannon entropy in bits per character. */
export function entropy(s) {
  const counts = new Map();
  for (const ch of s) counts.set(ch, (counts.get(ch) || 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / [...s].length;
    h -= p * Math.log2(p);
  }
  return h;
}

const mask = (match) => `${match.slice(0, 4)}…`;

// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 2): the strict mode. Measured on 2026-12-12 over MCP, the memory server refused 7 of 7 provider token formats and saved 4 of 4 generic
// credentials: a database URL with a password, `api_key = <hex>`, `password = <text>` and an `Authorization: Bearer` header, because ASSIGNMENT above reads only a QUOTED random-looking value.
// `scanText(text, { strict: true })` also looks for those. Only the memory server's own writes use it (write-policy.mjs, source 'server'): the Write/Edit hook and the commit check keep the
// default scan, because a stricter one there would block documentation and test fixtures that show such lines. A value must have a letter and a digit and must not be an identifier, a call,
// a reference or a type word (`password: hashedPassword`, `token = req.headers.authorization`, `password: string` are code and documentation, not credentials).
export const STRICT_RULES = ['credential-in-url', 'credential-assignment-strict', 'bearer-token'];
// The password of a URL is made of what a URL may carry without escaping; regex text in a shell snippet (`\([^@]*\)`) is not a password.
const URL_PASSWORD = /\b[a-z][a-z0-9+.-]{1,24}:\/\/[^\s:/@"'<>]{1,64}:([A-Za-z0-9._~%!+=-]{4,})@[^\s/"'<>]+/gi;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BEARER = /\bBearer\s+([A-Za-z0-9._~+/-]{20,}=*)/g;
const PASSWORD_LIKE = /\b\w*(?:passw(?:or)?d|pwd)s?\b\s*[:=]\s*["']?([^\s"',;]{6,})/gi;
const KEY_LIKE = /\b\w*(?:api[_-]?key|secret|token)s?\b\s*[:=]\s*["']?([^\s"',;]{16,})/gi;
const NOT_A_VALUE = /^(?:string|number|boolean|object|array|integer|required|optional|null|none|nil|undefined|true|false|secret|password|passwd|token|redacted|hidden|masked|removed|empty|unset|todo|tbd)$/i;
const URL_PASSWORD_WORDS = /^(?:pass|password|passwd|pwd|secret|changeme|user|username|root|admin|x+|\*+)$/i;

/** A value that could be a credential: has a letter and a digit, is not a placeholder, a type word, an identifier, a reference or a call. */
function credentialShaped(v, minEntropy = 0) {
  if (PLACEHOLDER.test(v) || NOT_A_VALUE.test(v)) return false;
  if (/^[$<{%([/]/.test(v) || /[()]/.test(v)) return false;
  if (/^[A-Za-z]+(?:[._][A-Za-z]+)*$/.test(v)) return false;
  if (!/\d/.test(v) || !/[A-Za-z]/.test(v)) return false;
  return !minEntropy || entropy(v) >= minEntropy;
}

function strictFindings(line, lineNo) {
  const out = [];
  const add = (rule, value) => out.push({ rule, line: lineNo, length: value.length, preview: mask(value) });
  for (const m of line.matchAll(URL_PASSWORD)) if (!URL_PASSWORD_WORDS.test(m[1]) && !PLACEHOLDER.test(m[1]) && !/^[$<{%]/.test(m[1])) add('credential-in-url', m[1]);
  for (const m of line.matchAll(BEARER)) if (!PLACEHOLDER.test(m[1]) && entropy(m[1]) >= 3.0) add('bearer-token', m[1]);
  for (const m of line.matchAll(PASSWORD_LIKE)) if (credentialShaped(m[1])) add('credential-assignment-strict', m[1]);
  // A UUID is refused when it stands alone (a real API key can be one) but not as the parameter of a URL (`?alt=media&token=<uuid>`, the signed images of imported documentation).
  for (const m of line.matchAll(KEY_LIKE)) if (credentialShaped(m[1], 3.0) && !(UUID.test(m[1]) && m.index > 0 && /[?&;]/.test(line[m.index - 1]))) add('credential-assignment-strict', m[1]);
  return out;
}

export function scanText(text, { strict = false } = {}) {
  if (typeof text !== 'string') throw new TypeError(`scanText needs a string, got ${text === null ? 'null' : typeof text}`);
  const findings = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length < 8) continue;
    for (const { rule, re } of PATTERNS) {
      re.lastIndex = 0;
      for (const m of line.matchAll(re)) findings.push({ rule, line: i + 1, length: m[0].length, preview: mask(m[0]) });
    }
    ASSIGNMENT.lastIndex = 0;
    for (const m of line.matchAll(ASSIGNMENT)) {
      const value = m[1];
      if (PLACEHOLDER.test(value) || entropy(value) < MIN_ENTROPY) continue;
      findings.push({ rule: 'credential-assignment', line: i + 1, length: value.length, preview: mask(value) });
    }
    if (strict) {
      // A quoted random-looking value is already a `credential-assignment`; the strict rule adds what that one misses and does not repeat it, so the server and the hook still name the same rules for every row of the shared table.
      const known = findings.some((f) => f.line === i + 1 && f.rule === 'credential-assignment');
      for (const f of strictFindings(line, i + 1)) if (!(known && f.rule === 'credential-assignment-strict')) findings.push(f);
    }
  }
  return { findings };
}

/** The rule names, for tests that prove every rule is exercised. */
export const RULES = [...PATTERNS.map((p) => p.rule), 'credential-assignment'];
