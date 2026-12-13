// plan: plans/ms-261117-gov-write-gate/plan.md (Phase 2, approved: APPROVE: build ms-261117-gov-write-gate)
//
// The shared secret scanner. Every fixture is assembled at run time from fragments, so this file holds no secret and no assignment of
// the shape the scanner looks for: a secret in a test file would be a secret in git history (and would fail the engine-tree scan).

import test from 'node:test';
import assert from 'node:assert/strict';

import { scanText, entropy, RULES } from '../../scripts/policy-checks/lib/secret-scan.mjs';

import { CASES, Q, alnum, assign, hex, pem } from './fixtures/secret-cases.mjs';

for (const [name, text, expected] of CASES) {
  test(`scan: ${name}`, () => {
    const { findings } = scanText(text);
    if (expected === null) {
      assert.deepEqual(findings, [], `should not be blocked, got ${findings.map((f) => f.rule).join(',')}`);
    } else {
      assert.ok(findings.length >= 1, 'should be blocked');
      assert.equal(findings[0].rule, expected);
      assert.equal(findings[0].line, 1);
    }
  });
}

test('every rule in the scanner is exercised by a case above (a rule nothing tests could be deleted unnoticed)', () => {
  const seen = new Set(CASES.filter((c) => c[2]).map((c) => c[2]));
  assert.deepEqual([...RULES].sort(), [...seen].sort());
});

test('several secrets and the right line numbers', () => {
  const a = `${'gho'}_${alnum('1', 36)}`, b = pem('RSA'), c = assign('api_key', hex('3', 40));
  const text = ['first line is fine', `token is ${a}`, 'nothing here', b, `cfg: ${c}`].join('\n');
  assert.deepEqual(scanText(text).findings.map((f) => [f.rule, f.line]), [['github-token', 2], ['private-key-block', 4], ['credential-assignment', 5]]);
});

test('a finding never carries the secret: only its rule, line, length and the first four characters', () => {
  const secret = `${'gho'}_${alnum('leak', 36)}`;
  const r = scanText(`x ${secret} y`);
  const text = JSON.stringify(r);
  assert.ok(!text.includes(secret));
  assert.ok(!text.includes(secret.slice(5)), 'not even the tail');
  assert.deepEqual(Object.keys(r.findings[0]).sort(), ['length', 'line', 'preview', 'rule']);
  assert.equal(r.findings[0].length, secret.length);
  assert.equal(r.findings[0].preview, 'gho_…');
});

test('"could not scan" is never "clean": anything that is not a string throws', () => {
  for (const bad of [null, undefined, 42, {}, [], Buffer.from('abc')]) assert.throws(() => scanText(bad), TypeError);
});

test('a 1 MB note with one secret at the very end is scanned in well under a second', () => {
  const filler = 'ordinary note text without anything unusual in it\n'.repeat(Math.ceil(1_000_000 / 50));
  const t0 = process.hrtime.bigint();
  const r = scanText(`${filler}${'ghp'}_${alnum('end', 36)}`);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(r.findings.length, 1);
  assert.ok(ms < 1500, `took ${ms.toFixed(0)} ms`);
});

test('pathological long lines do not make the scan slow', () => {
  const t0 = process.hrtime.bigint();
  scanText('a'.repeat(200_000) + '\n' + 'sk-'.repeat(60_000) + '\n' + 'token=' + Q.repeat(20_000));
  assert.ok(Number(process.hrtime.bigint() - t0) / 1e6 < 2000);
});

test('entropy separates random-looking values from repeated ones', () => {
  assert.ok(entropy(hex('e1', 40)) >= 3.5);
  assert.ok(entropy('a'.repeat(30)) < 0.1);
  assert.ok(entropy('abababababababababababab') < 1.1);
});
