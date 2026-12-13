// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 11, threshold T15). living-docs-exempt — see the plan.
// Runs in the private repository and in the engine. The provider is a small deterministic server on this machine: it answers each case from the good/bad example answers the case
// file carries, so the true counts are known before the run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { loadCases, gradeCase, planEval, systemPrompt, findSkill, saveReport, listReports } from '../skill-eval.mjs';
import { checkBase, chat } from '../skill-eval-providers.mjs';
import { scrub, setKey } from '../skill-eval-keys.mjs';
import { MG_ROOT } from '../../../tests/_root.mjs';

const MG = path.join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');
const SKILL = 'memory-recall';
const CASES = loadCases(findSkill(MG_ROOT, SKILL).folder);
const temp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-skill-eval-'));
// Built at run time so this file holds no key-shaped text.
const fakeKey = () => `${'sk'}-${'test'}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}ABCDEF`;

// Which cases the fake model gets right with the skill and without it: 9 of 12 and 4 of 12.
const GOOD_WITH = new Set(CASES.map((c) => c.id).filter((id) => !['r3', 'r5', 'r6'].includes(id)));
const GOOD_WITHOUT = new Set(['r1', 'rn1', 'rn2', 'rn3']);
const expected = (ids, kind) => CASES.filter((c) => (kind ? c.kind === kind : true)).filter((c) => ids.has(c.id)).length;

/** A fake provider speaking both the Ollama and the OpenAI chat formats. `mode`: normal | unauthorized (echoes the key in its error) | echo (repeats the key in its answer). */
async function fakeServer(mode = 'normal') {
  const seen = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      const system = body.messages?.[0]?.content ?? '';
      const user = body.messages?.[1]?.content ?? '';
      const auth = req.headers.authorization ?? '';
      seen.push({ path: req.url, auth, withSkill: system.includes('You follow this skill:'), user, system });
      if (mode === 'unauthorized') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: `Incorrect API key provided: ${auth.replace('Bearer ', '')}. You can find your key at the dashboard.` } }));
        return;
      }
      const c = CASES.find((x) => x.prompt === user);
      const withSkill = system.includes('You follow this skill:');
      const good = (withSkill ? GOOD_WITH : GOOD_WITHOUT).has(c?.id);
      let answer = c ? (good ? c.fixtures.good : c.fixtures.bad) : 'unknown case';
      if (mode === 'echo') answer += ` (your key is ${auth.replace('Bearer ', '')})`;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(req.url.startsWith('/api/chat') ? { message: { role: 'assistant', content: answer } } : { choices: [{ message: { role: 'assistant', content: answer } }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise((r) => server.close(r)) };
}

function env(dir, vault, extra = {}) {
  const e = { ...process.env, XDG_CONFIG_HOME: path.join(dir, 'cfg'), MG_MEMORY_VAULT: vault, MG_MEMORY_DATA: path.join(dir, 'data'), MG_MEMORY_EMBED_MODEL: '', MG_EVAL_KEYSTORE: 'none', ...extra };
  delete e.MG_MEMORY_VAULTS_FILE;
  delete e.MG_EVAL_API_KEY;
  return Object.assign(e, extra);
}

const run = (args, e, input) => new Promise((resolve) => {
  const child = spawn(process.execPath, ['--no-warnings', MG, 'skill', ...args], { env: e, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  child.on('close', (code) => resolve({ code, out, err }));
  child.stdin.end(input ?? '');
});

const allFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));

test('T15: with a fake provider the counts are the known ones: 9 of 12 with the skill, 4 of 12 without; positives and negatives counted apart; 24 requests, 12 of them carrying the skill', async () => {
  const dir = temp(); const vault = path.join(dir, 'notes'); fs.mkdirSync(vault);
  const srv = await fakeServer();
  try {
    const r = await run(['eval', SKILL, '--provider=ollama', '--model=fake', `--base-url=${srv.url}`, '--yes', '--json'], env(dir, vault));
    assert.equal(r.code, 0, r.err);
    const summary = JSON.parse(r.out);
    assert.deepEqual([summary.with.passed, summary.with.total], [expected(GOOD_WITH), 12]);
    assert.deepEqual([summary.without.passed, summary.without.total], [expected(GOOD_WITHOUT), 12]);
    assert.deepEqual([expected(GOOD_WITH), expected(GOOD_WITHOUT)], [9, 4], 'the table of the test itself');
    const report = JSON.parse(fs.readFileSync(summary.file, 'utf8'));
    assert.equal(report.calls, 24);
    assert.deepEqual(report.totals.positive.with, { passed: expected(GOOD_WITH, 'positive'), total: 7, errors: 0, skipped: 0 });
    assert.deepEqual(report.totals.negative.without, { passed: expected(GOOD_WITHOUT, 'negative'), total: 5, errors: 0, skipped: 0 });
    assert.equal(srv.seen.length, 24);
    assert.equal(srv.seen.filter((s) => s.withSkill).length, 12);
    assert.ok(srv.seen.every((s) => s.path === '/api/chat'), 'the Ollama format');
    assert.ok(srv.seen.every((s) => s.system.includes('memory_search(') && s.system.includes('memory_kg_add(')), 'both modes carry the same tool list');
    assert.ok(!srv.seen.filter((s) => !s.withSkill).some((s) => s.system.includes('Use when')), 'the bare run has no skill text');
    assert.ok(summary.file.startsWith(path.join(fs.realpathSync(vault), 'skill-evals')) || summary.file.startsWith(path.join(vault, 'skill-evals')), 'the report is in the vault');
  } finally { await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T15: the OpenAI-compatible format works the same, and sends the key as a bearer token only to the address it was given', async () => {
  const dir = temp(); const vault = path.join(dir, 'notes'); fs.mkdirSync(vault);
  const srv = await fakeServer();
  const key = fakeKey();
  try {
    const r = await run(['eval', SKILL, '--provider=openai', '--model=fake', `--base-url=${srv.url}`, '--yes', '--json'], env(dir, vault, { MG_EVAL_API_KEY: key }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([JSON.parse(r.out).with.passed, JSON.parse(r.out).without.passed], [9, 4]);
    assert.ok(srv.seen.every((s) => s.path === '/chat/completions' && s.auth === `Bearer ${key}`));
  } finally { await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T15: nothing is sent without --yes, and not when the number of requests is not the one that was agreed to', async () => {
  const dir = temp(); const vault = path.join(dir, 'notes'); fs.mkdirSync(vault);
  const srv = await fakeServer();
  try {
    const plan = await run(['eval', SKILL, '--plan', '--json'], env(dir, vault));
    assert.deepEqual(JSON.parse(plan.out), { skill: SKILL, cases: 12, negative: 5, calls: 24 });
    const noYes = await run(['eval', SKILL, '--provider=ollama', '--model=fake', `--base-url=${srv.url}`], env(dir, vault));
    assert.equal(noYes.code, 1);
    assert.match(noYes.err, /would send 24 requests .* to 127\.0\.0\.1:\d+, model fake\. Nothing was sent\. Add --yes/);
    const wrong = await run(['eval', SKILL, '--provider=ollama', '--model=fake', `--base-url=${srv.url}`, '--yes', '--expect-calls=20'], env(dir, vault));
    assert.equal(wrong.code, 1);
    assert.match(wrong.err, /you agreed to 20 requests but this skill would send 24: nothing was sent/);
    assert.equal(srv.seen.length, 0, 'no request reached the provider');
    assert.deepEqual(fs.existsSync(path.join(vault, 'skill-evals')), false, 'and no report was written');
  } finally { await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T15: the key is never in the report, the output, an error, or any file, even when the server repeats it in an error and in an answer', async () => {
  for (const mode of ['unauthorized', 'echo']) {
    const dir = temp(); const vault = path.join(dir, 'notes'); fs.mkdirSync(vault);
    const srv = await fakeServer(mode);
    const key = fakeKey();
    try {
      const r = await run(['eval', SKILL, '--provider=openai', '--model=fake', `--base-url=${srv.url}`, '--yes'], env(dir, vault, { MG_EVAL_API_KEY: key }));
      assert.ok(srv.seen.length > 0 && srv.seen.every((s) => s.auth === `Bearer ${key}`), 'the key did reach the server (so the scan below is meaningful)');
      assert.ok(!r.out.includes(key) && !r.err.includes(key), `${mode}: stdout/stderr hold the key`);
      for (const f of allFiles(dir)) assert.ok(!fs.readFileSync(f).includes(key), `${mode}: ${f} holds the key`);
      if (mode === 'unauthorized') {
        assert.match(r.out, /ABORTED: stopped after 3 calls in a row failed: HTTP 401/);
        assert.equal(srv.seen.length, 3, 'three failures in a row stop the run: the rest of the 24 requests are not sent');
      } else {
        assert.equal(r.code, 0, r.err);
        const report = JSON.parse(fs.readFileSync(allFiles(vault).find((f) => f.endsWith('.json')), 'utf8'));
        assert.ok(JSON.stringify(report).includes('[key removed]'), 'the echo was taken out of the saved answers');
      }
    } finally { await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('T15: a failed call is an error in the count, never a pass or a fail', async () => {
  const dir = temp(); const vault = path.join(dir, 'notes'); fs.mkdirSync(vault);
  const srv = await fakeServer('unauthorized');
  try {
    await run(['eval', SKILL, '--provider=openai', '--model=fake', `--base-url=${srv.url}`, '--yes'], env(dir, vault, { MG_EVAL_API_KEY: fakeKey() }));
    const report = JSON.parse(fs.readFileSync(allFiles(vault).find((f) => f.endsWith('.json')), 'utf8'));
    // The first three calls fail in the order without, with, without: 2 errors without the skill and 1 with it.
    assert.deepEqual([report.totals.without.errors, report.totals.with.errors], [2, 1]);
    assert.equal(report.totals.without.passed + report.totals.with.passed, 0);
    assert.ok(report.totals.without.skipped > 0, 'cases never asked are counted as skipped');
    assert.ok(report.aborted);
  } finally { await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the provider layer: a key never goes over plain http to another machine, an address with credentials is refused, an unknown provider is named', async () => {
  assert.throws(() => checkBase('openai', 'http://example.com/v1'), /never sent over plain http to another machine/);
  assert.equal(checkBase('openai', 'http://127.0.0.1:1234/v1/'), 'http://127.0.0.1:1234/v1');
  assert.equal(checkBase('openai', 'https://example.com/v1'), 'https://example.com/v1');
  assert.equal(checkBase('ollama', 'http://example.com:11434'), 'http://example.com:11434', 'no key, so http is the person\'s choice');
  assert.throws(() => checkBase('openai', 'https://user:pw@example.com/v1'), /key field, not in the address/);
  assert.throws(() => checkBase('openai', 'ftp://example.com'), /http:\/\/ or https:\/\//);
  await assert.rejects(chat({ kind: 'nope', baseUrl: 'http://127.0.0.1:1', model: 'm', system: 's', user: 'u' }), /unknown provider "nope"/);
  await assert.rejects(chat({ kind: 'openai', baseUrl: 'https://example.com/v1', model: 'm', system: 's', user: 'u' }), /needs a key/);
});

test('scrub takes the key out in every form it can come back in, and anything shaped like a key', () => {
  const key = fakeKey();
  const out = scrub(`a ${key} b ${JSON.stringify(key)} c ${encodeURIComponent(key)} d Bearer ${key} e ${'sk'}-${'proj'}-abcdefghijklmnop`, key);
  assert.ok(!out.includes(key) && !/sk-proj/.test(out), out);
  assert.equal(scrub('plain text', key), 'plain text');
  assert.equal(scrub(undefined, key), '');
});

test('each layer that takes the key out works on its own: the provider call (answer and error) and the saved report', async () => {
  const key = fakeKey();
  const reply = (status, body) => async () => new Response(body, { status });
  const answer = await chat({ kind: 'openai', baseUrl: 'https://example.com/v1', model: 'm', key, system: 's', user: 'u', fetchImpl: reply(200, JSON.stringify({ choices: [{ message: { content: `your key is ${key}` } }] })) });
  assert.ok(!answer.includes(key) && answer.includes('[key removed]'), answer);
  await assert.rejects(chat({ kind: 'openai', baseUrl: 'https://example.com/v1', model: 'm', key, system: 's', user: 'u', fetchImpl: reply(401, `{"error":"Incorrect API key provided: ${key}"}`) }), (e) => !e.message.includes(key) && /HTTP 401/.test(e.message));
  await assert.rejects(chat({ kind: 'openai', baseUrl: 'https://example.com/v1', model: 'm', key, system: 's', user: 'u', fetchImpl: async () => { throw Object.assign(new Error(`connect failed for ${key}`), { name: 'TypeError' }); } }), (e) => !e.message.includes(key));
  const dir = temp();
  try {
    const file = saveReport(dir, { skill: 's', date: '2026-12-04T10:00:00.000Z', provider: { kind: 'openai', model: 'm', host: 'example.com' }, note: `a stray ${key}`, results: [] }, key);
    assert.ok(!fs.readFileSync(file, 'utf8').includes(key));
    assert.equal(listReports(dir)[0].skill, 's');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 33): a self-hosted runner is a person's own Mac. Its service session has no login Keychain (the test failed there: `security -i` exit 1) and a test run must not write to a person's real Keychain.
const ownMac = process.env.RUNNER_ENVIRONMENT === 'self-hosted';
test('the Keychain: a key goes in on stdin, is used by an eval, and is gone after delete (macOS; a throwaway service name)', { skip: process.platform !== 'darwin' ? true : ownMac ? 'a self-hosted runner is a person\'s own Mac: no Keychain test there' : false }, async () => {
  const dir = temp(); const vault = path.join(dir, 'notes'); fs.mkdirSync(vault);
  const srv = await fakeServer();
  const service = `mg-eval-test-${process.pid}-${Date.now()}`;
  const key = fakeKey();
  // The Keychain lives under the person's real home; the test runner may have set another one.
  const realHome = { ...process.env, HOME: os.userInfo().homedir };
  const e = env(dir, vault, { MG_EVAL_KEYCHAIN_SERVICE: service, HOME: os.userInfo().homedir });
  delete e.MG_EVAL_KEYSTORE;
  try {
    const set = await run(['key', 'set', 'openai'], e, `${key}\n`);
    assert.equal(set.code, 0, set.err);
    assert.ok(!set.out.includes(key) && !set.err.includes(key));
    assert.deepEqual(JSON.parse((await run(['key', 'status', 'openai'], e)).out), { stored: true, source: 'keychain' });
    const results = await run(['results', '--json'], e);
    assert.ok(!results.out.includes(key), 'the results list says a key is stored, never what it is');
    assert.deepEqual(JSON.parse(results.out).providers.openai.key, { stored: true, source: 'keychain' });
    const r = await run(['eval', SKILL, '--provider=openai', '--model=fake', `--base-url=${srv.url}`, '--yes', '--json'], e);
    assert.equal(r.code, 0, r.err);
    assert.ok(srv.seen.length === 24 && srv.seen.every((s) => s.auth === `Bearer ${key}`), 'the stored key was the one sent');
    for (const f of allFiles(dir)) assert.ok(!fs.readFileSync(f).includes(key), `${f} holds the key`);
    assert.match((await run(['key', 'delete', 'openai'], e)).out, /key removed/);
    assert.deepEqual(JSON.parse((await run(['key', 'status', 'openai'], e)).out), { stored: false, source: null });
    assert.notEqual(spawnSync('security', ['find-generic-password', '-s', service, '-a', 'openai'], { stdio: 'ignore', env: realHome }).status, 0, 'the item is gone from the Keychain');
  } finally {
    spawnSync('security', ['delete-generic-password', '-s', service, '-a', 'openai'], { stdio: 'ignore', env: realHome });
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a key that would need quoting, or that is not a key at all, is refused before anything is stored; setting a key without a Keychain says so', () => {
  assert.throws(() => setKey('openai', 'has a space and "quotes"', { env: { MG_EVAL_KEYSTORE: 'keychain' } }), process.platform === 'darwin' ? /does not look like an API key/ : /no secure place/);
  assert.throws(() => setKey('openai', 'abcdefghijklmnop', { env: { MG_EVAL_KEYSTORE: 'none' } }), /no secure place to keep a key/);
  assert.throws(() => setKey('Open AI', 'abcdefghijklmnop'), /lowercase letters, digits and hyphens/);
});

test('the prompt: both modes carry the tool list, only "with" carries the skill, and the cases are graded by their own criteria', () => {
  const tools = [{ name: 'memory_search', access: 'read', description: 'Search notes', parameters: { properties: { query: { type: 'string' } }, required: ['query'] } }];
  const bare = systemPrompt(tools, null);
  const withSkill = systemPrompt(tools, 'SKILL TEXT');
  assert.ok(bare.includes('memory_search(query: string) [read]: Search notes'));
  assert.ok(withSkill.startsWith(bare) && withSkill.includes('You follow this skill:\n\nSKILL TEXT') && !bare.includes('SKILL TEXT'));
  const c = CASES.find((x) => x.id === 'r4');
  assert.equal(gradeCase(c, c.fixtures.good).pass, true);
  assert.deepEqual(gradeCase(c, c.fixtures.bad), { pass: false, failed: ['limits the search to the folder'] });
  assert.equal(planEval(MG_ROOT, 'util-memory-capture').calls, 24);
});
