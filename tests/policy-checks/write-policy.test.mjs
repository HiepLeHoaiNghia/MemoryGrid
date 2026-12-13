// plan: plans/ms-261117-gov-write-gate/plan.md (Phase 3, approved: APPROVE: build ms-261117-gov-write-gate)
//
// checkWrite(): the one verdict on a write. Fixtures are assembled at run time (no secret in this file).

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkWrite, resolveInside, SERVER_WRITE_DIRS } from '../../scripts/policy-checks/lib/write-policy.mjs';

const alnum = (seed, n) => crypto.createHash('sha512').update(seed).digest('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, n);
const TOKEN = () => `${'gho'}_${alnum('wp', 36)}`;

function vault() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-wp-'));
  const real = fs.realpathSync(root);
  fs.mkdirSync(path.join(real, 'captures'));
  fs.mkdirSync(path.join(real, 'kg'));
  fs.mkdirSync(path.join(real, 'notes'));
  const audit = path.join(real, 'logs', 'policy-audit.jsonl');
  return { root: real, audit, lines: () => (fs.existsSync(audit) ? fs.readFileSync(audit, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []), done: () => fs.rmSync(real, { recursive: true, force: true }) };
}

const w = (v, over) => checkWrite({ root: v.root, path: 'captures/a.md', content: 'a harmless note\n', allowedDirs: SERVER_WRITE_DIRS, auditFile: v.audit, ...over });

test('a harmless note inside an allowed folder is allowed and leaves no audit line', () => {
  const v = vault();
  try {
    assert.deepEqual(w(v), { allow: true });
    assert.deepEqual(v.lines(), []);
    assert.deepEqual(w(v, { path: 'kg/x-1234.md' }), { allow: true });
  } finally { v.done(); }
});

test('a secret is refused with the rule and line, and exactly one audit line records it without the secret', () => {
  const v = vault();
  try {
    const secret = TOKEN();
    const r = w(v, { content: `line one\ntoken: ${secret}\n`, source: 'server' });
    assert.equal(r.allow, false);
    assert.equal(r.rule, 'secret-detected');
    assert.match(r.reason, /github-token.*line 2/);
    assert.ok(!JSON.stringify(r).includes(secret.slice(4)), 'the verdict carries no secret');
    const lines = v.lines();
    assert.equal(lines.length, 1);
    assert.deepEqual([lines[0].policy, lines[0].action, lines[0].source, lines[0].eventKey, lines[0].path], ['write-secret-gate', 'block', 'server', 'write:server', 'captures/a.md']);
    assert.equal(typeof lines[0].ts, 'string');
    assert.ok(!fs.readFileSync(v.audit, 'utf8').includes(secret.slice(4)), 'the audit line carries no secret');
  } finally { v.done(); }
});

test('paths: outside the allowed folders, parent traversal, absolute, empty, NUL, backslash tricks and a symlink out of the vault are all refused', () => {
  const v = vault();
  try {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-wp-out-'));
    fs.symlinkSync(outside, path.join(v.root, 'captures', 'escape'));
    const bad = ['notes/x.md', '../x.md', 'captures/../../x.md', '/etc/passwd', 'C:/x.md', '', '   ', 'captures/a\0.md', 'captures\\..\\..\\x.md', 'captures/escape/x.md'];
    for (const p of bad) {
      const r = w(v, { path: p });
      assert.equal(r.allow, false, `${JSON.stringify(p)} must be refused`);
      assert.equal(r.rule, 'path-not-allowed');
    }
    assert.equal(w(v, { path: 42 }).allow, false, 'a non-string path is refused');
    assert.equal(fs.readdirSync(outside).length, 0);
    fs.rmSync(outside, { recursive: true, force: true });
  } finally { v.done(); }
});

test('with no folder list, any folder of the vault is allowed (the hook case) but the vault boundary still holds', () => {
  const v = vault();
  try {
    assert.equal(checkWrite({ root: v.root, path: 'notes/x.md', content: 'ok', auditFile: v.audit }).allow, true);
    assert.equal(checkWrite({ root: v.root, path: '../x.md', content: 'ok', auditFile: v.audit }).allow, false);
  } finally { v.done(); }
});

test('content that is not valid UTF-8, or not text at all, is refused instead of scanned as something else', () => {
  const v = vault();
  try {
    const r = w(v, { content: new Uint8Array([0x68, 0x69, 0xff, 0xfe]) });
    assert.equal(r.allow, false);
    assert.equal(r.rule, 'content-not-decodable');
    assert.equal(w(v, { content: new Uint8Array(Buffer.from('plain bytes ok')) }).allow, true);
    for (const c of [null, undefined, 42, {}]) assert.equal(w(v, { content: c }).rule, 'content-not-decodable');
  } finally { v.done(); }
});

test('FAIL-CLOSED: a scanner that throws, or a vault root that cannot be read, is a denial', () => {
  const v = vault();
  try {
    const r = w(v, { scan: () => { throw new Error('scanner exploded'); } });
    assert.equal(r.allow, false);
    assert.equal(r.rule, 'gate-error');
    assert.match(r.reason, /scanner exploded/);
    assert.equal(v.lines().at(-1).action, 'error');
    assert.equal(checkWrite({ root: path.join(v.root, 'no-such-vault'), path: 'captures/a.md', content: 'x', allowedDirs: SERVER_WRITE_DIRS }).allow, false);
  } finally { v.done(); }
});

test('a denial stays a denial when its audit line cannot be written, and says so', () => {
  const v = vault();
  try {
    fs.writeFileSync(path.join(v.root, 'blocker'), 'a file, so a folder cannot be made under it');
    const r = w(v, { content: TOKEN(), auditFile: path.join(v.root, 'blocker', 'audit.jsonl') });
    assert.equal(r.allow, false);
    assert.ok(r.auditError, 'the caller is told the audit line was not written');
    assert.equal(w(v, { content: TOKEN(), auditFile: undefined }).allow, false, 'no audit file configured: still a denial');
  } finally { v.done(); }
});

test('there is no way to switch the gate off: no option, marker in the content or environment variable changes the verdict', () => {
  const v = vault();
  try {
    const secret = TOKEN();
    process.env.POLICY_ENGINE = 'off';
    for (const content of [`secrets-scan: skipped — fixture\n${secret}`, `<!-- write-secret-gate: skipped — ok -->\n${secret}`, secret]) {
      assert.equal(w(v, { content, escape: true, force: true, skip: true }).allow, false);
    }
  } finally { delete process.env.POLICY_ENGINE; v.done(); }
});

test('resolveInside returns the vault-relative path and the resolved absolute path for a good write', () => {
  const v = vault();
  try {
    const r = resolveInside(v.root, 'captures//sub/../a.md', ['captures']);
    assert.deepEqual([r.ok, r.rel], [true, 'captures/a.md']);
    assert.equal(r.abs, path.join(v.root, 'captures', 'a.md'));
  } finally { v.done(); }
});
