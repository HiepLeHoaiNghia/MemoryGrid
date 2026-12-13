// plan: plans/ms-261117-gov-write-gate/plan.md (Phase 4, approved: APPROVE: build ms-261117-gov-write-gate)
//
// The memory server's write gate: capture, kg_add and kg_invalidate go through checkWrite() before anything touches the disk.
// Fixtures are assembled at run time (this file holds no secret).

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackend } from '../tier0/index.mjs';
import { callTool } from '../mcp-server.mjs';

const alnum = (seed, n) => crypto.createHash('sha512').update(seed).digest('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, n);
const credential = () => `${'gho'}_${alnum('write-gate', 36)}`;

function setup() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-wg-'));
  const vault = path.join(tmp, 'vault');
  fs.mkdirSync(vault);
  fs.writeFileSync(path.join(vault, 'seed.md'), '# Seed\n\nan ordinary note\n');
  const auditFile = path.join(tmp, 'audit.jsonl');
  const previous = process.env.POLICY_AUDIT_LOG;
  process.env.POLICY_AUDIT_LOG = auditFile;
  const backend = createBackend({ vaultRoot: vault, dataDir: path.join(tmp, 'data') });
  backend.reindex({ full: true });
  const files = () => fs.readdirSync(vault, { recursive: true }).filter((p) => fs.statSync(path.join(vault, p)).isFile()).sort();
  const audit = () => (fs.existsSync(auditFile) ? fs.readFileSync(auditFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { backend, vault, files, audit, auditFile, done: async () => { await backend.close(); if (previous === undefined) delete process.env.POLICY_AUDIT_LOG; else process.env.POLICY_AUDIT_LOG = previous; fs.rmSync(tmp, { recursive: true, force: true }); } };
}

test('capture refuses a secret in the text or in the source label: nothing is written, nothing is searchable, one audit line each', async () => {
  const s = setup();
  try {
    const before = s.files();
    await assert.rejects(async () => s.backend.capture(`zxqjrefusal bot uses ${credential()}`), /write refused \(secret-detected\)/);
    await assert.rejects(async () => s.backend.capture('harmless', { source: credential() }), /write refused \(secret-detected\)/);
    assert.deepEqual(s.files(), before, 'no file appeared');
    assert.deepEqual(await s.backend.search('zxqjrefusal', { limit: 5 }), []);
    const lines = s.audit();
    assert.equal(lines.length, 2);
    assert.ok(lines.every((l) => l.policy === 'write-secret-gate' && l.action === 'block' && l.source === 'server' && l.rule === 'secret-detected' && l.path.startsWith('captures/')));
    assert.ok(!fs.readFileSync(s.auditFile, 'utf8').includes(credential().slice(4)), 'the audit log holds no secret');
  } finally { await s.done(); }
});

test('kg_add refuses a secret in subject, predicate or object; a clean fact can still be ended with kg_invalidate', async () => {
  const s = setup();
  try {
    const before = s.files();
    for (const f of [{ subject: 'Bot', predicate: 'has', object: credential() }, { subject: 'Bot', predicate: credential(), object: 'x' }, { subject: credential(), predicate: 'is', object: 'x' }]) {
      await assert.rejects(async () => s.backend.kg_add(f), /write refused \(secret-detected\)/);
    }
    assert.deepEqual(s.files(), before);
    assert.deepEqual((await s.backend.kg_query({ entity: 'Bot' })).facts, []);
    await s.backend.kg_add({ subject: 'Max', predicate: 'lives in', object: 'Hanoi' });
    // kg_invalidate writes only dates onto a fact that kg_add already vetted, so no secret can reach it; its call to the gate is
    // defence in depth (path and folder checks) and a clean invalidate must still work.
    assert.deepEqual(s.backend.kg_invalidate({ subject: 'Max', predicate: 'lives in', object: 'Hanoi', ended: '2024-01-01' }), { updated: 1 });
  } finally { await s.done(); }
});

test('harmless captures and facts are written exactly as before, with no audit line', async () => {
  const s = setup();
  try {
    const r = await s.backend.capture('The staging port is 8443.', { source: 'chat:1' });
    assert.match(r.path, /^captures\/[^/]+\.md$/);
    await s.backend.kg_add({ subject: 'Max', predicate: 'lives in', object: 'Hanoi', valid_from: '2023-01-01' });
    assert.equal((await s.backend.kg_query({ entity: 'Max' })).count, 1);
    assert.deepEqual(s.audit(), []);
  } finally { await s.done(); }
});

test('through the MCP tools: the refusal is an error result that says why and never repeats the secret', async () => {
  const s = setup();
  try {
    const secret = credential();
    const r = await callTool(s.backend, 'memory_capture', { text: `the key is ${secret}` });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /write refused \(secret-detected\).*github-token/);
    assert.ok(!r.content[0].text.includes(secret.slice(4)));
    const k = await callTool(s.backend, 'memory_kg_add', { subject: 'Bot', predicate: 'token', object: secret });
    assert.equal(k.isError, true);
    assert.ok(!JSON.stringify(k).includes(secret.slice(4)));
    assert.equal((await callTool(s.backend, 'memory_capture', { text: 'fine' })).isError, undefined);
  } finally { await s.done(); }
});

test('FAIL-CLOSED: when the shared policy module cannot run, writes are refused rather than waved through', async () => {
  const s = setup();
  try {
    const before = s.files();
    // an audit location that cannot be created must not turn a refusal into a write
    process.env.POLICY_AUDIT_LOG = path.join(s.vault, 'seed.md', 'cannot', 'audit.jsonl');
    const b2 = createBackend({ vaultRoot: s.vault, dataDir: path.join(path.dirname(s.vault), 'data2') });
    await assert.rejects(async () => b2.capture(credential()), /write refused \(secret-detected\)/);
    assert.deepEqual(s.files(), before);
    await b2.close();
  } finally { await s.done(); }
});
