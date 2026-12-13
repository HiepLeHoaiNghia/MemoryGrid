// plan: plans/ms-261117-gov-write-gate/plan.md (Phase 6, approved: APPROVE: build ms-261117-gov-write-gate)
//
// One table of write contents with the verdict every gate must give, shared by the scanner tests and by the server-versus-hook parity
// test: a case added here is checked everywhere. Every fixture is assembled at run time from fragments, so this file holds no secret.

import crypto from 'node:crypto';

export const Q = String.fromCharCode(34);
export const rep = (s, n) => s.repeat(n);
export const hex = (seed, n) => crypto.createHash('sha256').update(seed).digest('hex').slice(0, n); // looks random, is not a credential
export const alnum = (seed, n) => crypto.createHash('sha512').update(seed).digest('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, n);
export const assign = (name, value, sep = ' = ') => `${name}${sep}${Q}${value}${Q}`;
export const pem = (kind) => ['-----BEGIN ', kind, kind ? ' ' : '', 'PRIVATE KEY', '-----'].join('');

// [name, text, expected rule or null]
export const CASES = [
  ['GitHub classic token', `use gh${'p'}_${alnum('a', 36)}`, 'github-token'],
  ['GitHub OAuth token (the shape that leaked)', `${'gho'}_${alnum('b', 36)}`, 'github-token'],
  ['GitHub server token', `${'ghs'}_${alnum('c', 36)}`, 'github-token'],
  ['GitHub user-to-server token', `${'ghu'}_${alnum('d', 36)}`, 'github-token'],
  ['GitHub refresh token', `${'ghr'}_${alnum('e', 36)}`, 'github-token'],
  ['GitHub fine-grained token', `${'github'}_pat_${alnum('f', 70)}`, 'github-fine-grained-token'],
  ['AWS access key id', `${'AKIA'}${alnum('g', 16).toUpperCase()}`, 'aws-access-key-id'],
  ['AWS temporary key id', `${'ASIA'}${alnum('h', 16).toUpperCase()}`, 'aws-access-key-id'],
  ['RSA private key header', pem('RSA'), 'private-key-block'],
  ['OpenSSH private key header', pem('OPENSSH'), 'private-key-block'],
  ['bare private key header', pem(''), 'private-key-block'],
  ['PGP private key block', ['-----BEGIN PGP ', 'PRIVATE KEY BLOCK', '-----'].join(''), 'private-key-block'],
  ['Slack token', `${'xoxb'}-${rep('1', 12)}-${alnum('i', 24)}`, 'slack-token'],
  ['Stripe live secret key', `${'sk_live'}_${alnum('j', 24)}`, 'stripe-live-key'],
  ['Stripe live restricted key', `${'rk_live'}_${alnum('k', 24)}`, 'stripe-live-key'],
  ['live secret key written with a hyphen', `${'sk-live'}-${alnum('u', 24)}`, 'live-key-hyphenated'],
  ['live restricted key written with a hyphen', `${'rk-live'}-${alnum('v', 24)}`, 'live-key-hyphenated'],
  ['a name that only starts like a live key is not one', 'use the sk-live-chat model for the demo', null],
  ['OpenAI-style key (one unbroken run)', `${'sk'}-${alnum('l', 48)}`, 'openai-style-key'],
  ['Anthropic key with hyphens', `${'sk-ant'}-api03-${alnum('m', 40)}-${alnum('n', 10)}`, 'anthropic-key'],
  ['OpenAI project key', `${'sk-proj'}-${alnum('o', 50)}`, 'openai-project-key'],
  ['JWT', ['eyJ' + alnum('p', 20), 'eyJ' + alnum('q', 20), alnum('r', 20)].join('.'), 'jwt'],
  ['high-entropy api_key assignment', assign('api_key', hex('s', 40)), 'credential-assignment'],
  ['high-entropy token assignment with a colon', assign('token', alnum('t', 32), ': '), 'credential-assignment'],
  ['high-entropy password assignment in a config line', `db.${assign('password', hex('u', 36))}`, 'credential-assignment'],
  // ---- must NOT be blocked ----
  ['prose that names a token prefix', 'GitHub OAuth tokens start with the gho_ prefix and are 40 characters long', null],
  ['a short word after a prefix', `${'ghp'}_abc`, null],
  ['a UUID', '3af65701-78a0-4b7c-9d2e-6f1a0b9c8d7e', null],
  ['a sha256 digest', hex('v', 64), null],
  ['a key NAME made of hex groups joined by hyphens (the reviews/ data)', ['sk', hex('w', 8), hex('x', 4), hex('y', 4), hex('z', 4), hex('w2', 12)].join('-'), null],
  ['a placeholder value', assign('token', 'your-' + 'token-goes-here-please'), null],
  ['changeme', assign('password', 'changeme-' + 'changeme-changeme'), null],
  ['an example value', assign('api_key', 'example-' + 'key-for-documentation'), null],
  ['a low-entropy value', assign('secret', 'a'.repeat(30)), null],
  ['an environment reference', assign('token', '${' + 'GITHUB_TOKEN_FROM_ENV_VAR' + '}'), null],
  ['a value that is too short', assign('password', 'short'), null],
  ['a field that only starts like a credential name (a real false positive in this repo)', assign('tokenizer', 'gpt-tokenizer/encoding/cl100k_base', ': '), null],
  ['camelCase credential names still count', assign('clientSecret', hex('cs', 40), ': '), 'credential-assignment'],
  ['a plural credential name still counts', assign('access_tokens', alnum('at', 32), ': '), 'credential-assignment'],
  ['a public key header', ['-----BEGIN ', 'PUBLIC KEY', '-----'].join(''), null],
  ['AKIA inside a word', 'the word AKIAMBA is not a key id', null],
  ['ordinary long prose', 'The quick brown fox jumps over the lazy dog and keeps running through the field of tall grass until sunset. '.repeat(20), null],
  ['empty text', '', null],
];
