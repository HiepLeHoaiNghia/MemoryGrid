// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, A2): where the access token comes from, and how a request is checked against it.
// living-docs-exempt — test of scripts/memory-core/auth-token.mjs, no docs/features doc tracks it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveToken, bearerOk, clientAuthHeaders, tokenFilePath } from '../auth-token.mjs';

const home = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-auth-'));

test('with nothing set the token is made once, stored owner-only, and the next start reads the same one', () => {
  const h = home();
  const first = resolveToken({}, { home: h });
  assert.equal(first.source, 'created');
  assert.match(first.token, /^[0-9a-f]{64}$/);
  assert.equal(first.path, path.join(h, '.config', 'memorygrid', 'memory-token'));
  assert.equal(fs.statSync(first.path).mode & 0o777, 0o600);
  const second = resolveToken({}, { home: h });
  assert.deepEqual([second.source, second.token], ['file', first.token]);
});

test('the order is off, then the environment, then the file', () => {
  const h = home();
  const file = tokenFilePath({}, h);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'from-the-file\n');
  assert.equal(resolveToken({ MG_MEMORY_TOKEN: 'from-env' }, { home: h }).token, 'from-env');
  assert.equal(resolveToken({}, { home: h }).token, 'from-the-file');
  assert.deepEqual(resolveToken({ MG_MEMORY_AUTH: 'OFF', MG_MEMORY_TOKEN: 'from-env' }, { home: h }), { token: null, source: 'off' });
  assert.equal(resolveToken({ XDG_CONFIG_HOME: path.join(h, 'xdg'), MG_MEMORY_TOKEN: '  ' }, { home: h }).source, 'created', 'a blank token is no token, and XDG_CONFIG_HOME moves the file');
  assert.ok(fs.existsSync(path.join(h, 'xdg', 'memorygrid', 'memory-token')));
});

test('an empty token file is an error, not a service that lets everybody in', () => {
  const h = home();
  const file = path.join(h, 'empty');
  fs.writeFileSync(file, '');
  // an empty file is replaced? No: `wx` refuses to overwrite it, and a token of nothing is refused.
  assert.throws(() => resolveToken({ MG_MEMORY_TOKEN_FILE: file }, { home: h }), /empty/);
});

test('bearerOk accepts exactly the token under the Bearer scheme', () => {
  assert.equal(bearerOk('Bearer abc', 'abc'), true);
  assert.equal(bearerOk('bearer abc', 'abc'), true, 'the scheme name is not case sensitive');
  assert.equal(bearerOk('Bearer abd', 'abc'), false);
  assert.equal(bearerOk('Bearer abcd', 'abc'), false, 'a longer string is not a match');
  assert.equal(bearerOk('Basic abc', 'abc'), false);
  assert.equal(bearerOk(undefined, 'abc'), false);
  assert.equal(bearerOk('Bearer abc', ''), false, 'no token set never matches');
  assert.equal(bearerOk('Bearer abc def', 'abc'), false);
});

test('a client on the same account finds the token without creating one', () => {
  const h = home();
  assert.deepEqual(clientAuthHeaders({}, { home: h }), {}, 'no service has run yet: nothing to send, nothing created');
  assert.equal(fs.existsSync(path.join(h, '.config')), false);
  const made = resolveToken({}, { home: h });
  assert.deepEqual(clientAuthHeaders({}, { home: h }), { Authorization: `Bearer ${made.token}` });
  assert.deepEqual(clientAuthHeaders({ MG_MEMORY_TOKEN: 'x' }, { home: h }), { Authorization: 'Bearer x' });
  assert.deepEqual(clientAuthHeaders({ MG_MEMORY_AUTH: 'off' }, { home: h }), {});
});
