// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 49, threshold T137). living-docs-exempt — test of scripts/memory-core/screen-tools.mjs.
//
// The tools run the same command as the screens, so the check that matters is the one an agent's door has to pass: the tool's answer and the command's answer are the same
// for the same data. Also: nothing is written, a bad argument starts no program, and a long answer is paged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SCREEN_TOOL_DEFS, SCREEN_TOOL_NAMES, callScreenTool, argvFor, pageResult, withScreens, MG_PATH, PAGE_CHARS } from '../screen-tools.mjs';
import { toolsFor, UNTRUSTED_NOTICE } from '../mcp-server.mjs';

const NOTES = [
  ['alpha', 'The billing worker retries a failed invoice three times and then sends an email to the owner of the account so nobody loses a payment.'],
  ['beta', 'The billing worker retries a failed invoice three times and then emails the account owner so that no payment is lost by accident.'],
  ['gamma', 'Hanoi office opening hours are from eight in the morning until five in the afternoon on every weekday except public holidays.'],
  ['delta', 'Saigon office opening hours are from nine in the morning until six in the evening on every weekday except public holidays and tet.'],
  ['epsilon', 'The release checklist says to tag the commit, build the package, upload the package, and then announce the release to the team.'],
  ['zeta', 'To announce a release first tag the commit then build and upload the package and finally tell the whole team about it.'],
  ['eta', 'Coffee beans should be stored in a dark cool place in an airtight container and ground just before brewing for the best taste.'],
  ['theta', 'A mind map helps to see how ideas connect and which topics keep coming back when a person writes notes over many months.'],
  ['iota', 'The quarterly plan lists three goals: faster search, simpler setup, and fewer surprises for people who open the app for the first time.'],
  ['kappa', 'Every note should say in its first line what it is about so that a search result can be understood without opening the whole note.'],
  ['lambda', 'Ollama runs a language model on the same machine so that the notes never leave the computer of the person who owns them at all.'],
  ['mu', 'Backups of the notes folder go to an external disk every week and the disk is kept in a different room than the computer itself.'],
];
const stable = (v) => JSON.parse(JSON.stringify(v, (k, x) => (/_at$/.test(k) ? undefined : x))); // a time stamp (generated_at, audited_at…) differs between two runs of the same command
const unpage = (v) => {
  if (v && typeof v === 'object' && v.paging) {
    if (v.paging.key === null) return v.items;
    const { paging, ...rest } = v;
    return rest;
  }
  return v;
};

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-screens-')));
  const home = path.join(root, 'home');
  const vault = path.join(root, 'vault');
  fs.mkdirSync(path.join(home, '.config', 'memorygrid'), { recursive: true });
  fs.mkdirSync(path.join(vault, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config', 'memorygrid', 'vaults.yaml'), `vaults:\n  - name: mine\n    path: ${JSON.stringify(vault)}\n`);
  for (const [n, body] of NOTES) fs.writeFileSync(path.join(vault, 'notes', `${n}.md`), `# ${n}\n${body}\n`);
  // MG_MEMORY_EMBED_MODEL empty = vector search off = `mg memory status` makes no request to Ollama. Without it the tool and the command each probed the real Ollama of the machine, and
  // on the CI runner of the release commit of 0.30.1 it answered the first time and not the second (plan-exempt — plans/261212-two-flaky-tests/plan.md, T137).
  const env = { PATH: process.env.PATH, HOME: home, MG_MEMORY_EMBED_MODEL: '' };
  return { root, home, vault, env };
}
function hashTree(dir, skip = []) {
  const h = createHash('sha1');
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      if (skip.includes(e.name)) continue;
      if (e.isDirectory()) walk(p);
      else { h.update(path.relative(dir, p)); h.update(fs.readFileSync(p)); }
    }
  };
  walk(dir);
  return h.digest('hex');
}
const first = (r) => JSON.parse(r.content[0].text);
const direct = (argv, env) => {
  const r = spawnSync(process.execPath, [MG_PATH, ...argv], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

const ARGS = { mg_features_show: { id: 'engine-cli' } };
const COMMAND = { mg_status: ['memory', 'status'], mg_hygiene: ['memory', 'hygiene'], mg_consolidate: ['memory', 'consolidate'], mg_conflicts: ['memory', 'conflicts'], mg_review: ['memory', 'review'], mg_dream: ['memory', 'dream'], mg_progress: ['progress', 'list'], mg_kg_list: ['memory', 'kg', 'list'], mg_skills_board: ['skill', 'board'], mg_skills_results: ['skill', 'results'], mg_features_list: ['features', 'list'], mg_features_show: ['features', 'show', 'engine-cli'], mg_tools_list: ['tools', 'list'], mg_sources_list: ['source', 'list'], mg_source_scopes: ['source', 'scopes'], mg_brain_status: ['brain', 'status'] }; // plan-exempt — plans/261208-progress-log/plan.md (Phase 1, T164): mg_progress is a read tool

test('T137 a: the server lists the eleven memory tools, fifteen read tools and (T139 a) five write tools; memory contract v1 is untouched', async () => {
  const stub = async (backend, msg) => ({ jsonrpc: '2.0', id: msg.id, result: { tools: Array.from({ length: 11 }, (_, i) => ({ name: `memory_${i}` })) } });
  const listed = (await withScreens(stub)({}, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).result.tools;
  assert.equal(listed.length, 37); // plan-exempt — plans/261208-progress-log/plan.md (Phase 1, T164): 35 plus mg_progress and mg_progress_add
  assert.equal(new Set(listed.map((t) => t.name)).size, 37, 'no name twice');
  assert.equal(SCREEN_TOOL_DEFS.length, 26);
  for (const t of SCREEN_TOOL_DEFS) {
    const reads = Object.keys(COMMAND).includes(t.name);
    assert.match(t.description, reads ? /^Read only\. Changes nothing\./ : /^Can change things, but only after a preview\./, t.name);
    assert.equal(t.inputSchema.type, 'object');
    assert.equal(t.inputSchema.additionalProperties, false, 'an argument nobody declared is refused');
    assert.ok(reads || /^mg_(review_renew|review_undo|brain_preset_add|brain_preset_remove|brain_undo|import|source_map|features_add|skill_eval|progress_add)$/.test(t.name), `${t.name} is a read tool with its command in this test or one of the ten write tools`);
  }
  assert.equal(toolsFor({}).length, 4, 'the contract still has its core four (the optional ones come from the backend)');
  assert.equal([...SCREEN_TOOL_NAMES].some((n) => toolsFor({ capture() {}, kg_add() {}, kg_query() {}, kg_invalidate() {}, knowledge_create() {}, knowledge_verify() {}, knowledge_stale() {} }).some((t) => t.name === n)), false, 'screen tools are not in the contract list');
  // every other message goes through
  const passed = await withScreens(async (b, m) => ({ jsonrpc: '2.0', id: m.id, result: 'inner' }))({}, { jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.equal(passed.result, 'inner');
});

test('T137 b, c, f: each tool answers exactly what its command prints for the same data, nothing is written, and only the tools that show note text carry the UNTRUSTED notice', async () => {
  const f = fixture();
  try {
    // The person's data is the vault and the configuration. A cache is not: the search index goes to ~/.cache, and `tools list` probes `uv` and `npm`, which leave their own cache and log (measured 2026-12-08).
    const CACHES = ['.cache', '.npm'];
    const before = { vault: hashTree(f.vault), home: hashTree(f.home, CACHES) };
    for (const [name, argv] of Object.entries(COMMAND)) {
      const r = await callScreenTool(name, { ...(ARGS[name] ?? {}), limit: 1000 }, { env: f.env, notice: UNTRUSTED_NOTICE });
      assert.ok(!r.isError, `${name}: ${r.content?.[0]?.text}`);
      const got = stable(unpage(first(r)));
      const want = stable(direct([...argv, '--json'], f.env));
      assert.deepEqual(got, want, `${name}: the tool and the command say the same`);
      const withNotes = ['mg_hygiene', 'mg_consolidate', 'mg_conflicts', 'mg_review', 'mg_dream', 'mg_kg_list', 'mg_progress'].includes(name); // plan-exempt — plans/261208-progress-log/plan.md (Phase 1, T164): a progress line is text a person or an agent wrote
      assert.equal(r.content.length, withNotes ? 2 : 1, `${name}: notice only where the answer holds text from notes`);
      if (withNotes) assert.equal(r.content[1].text, UNTRUSTED_NOTICE);
    }
    assert.deepEqual({ vault: hashTree(f.vault), home: hashTree(f.home, CACHES) }, before, 'the vault and the configuration are byte for byte as they were');
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('T137 d: a long answer is paged at its longest list with the total, a short one with no limit is returned whole', () => {
  const small = { a: [1, 2, 3], b: 'x' };
  assert.deepEqual(pageResult(small), small, 'short and no limit asked: untouched');
  const long = { name: 'x', rows: Array.from({ length: 400 }, (_, i) => ({ i, text: 'y'.repeat(100) })), tiny: [1] };
  assert.ok(JSON.stringify(long).length > PAGE_CHARS);
  const p = pageResult(long);
  assert.equal(p.rows.length, 50, 'default page');
  assert.deepEqual(p.paging, { key: 'rows', total: 400, offset: 0, limit: 50, truncated: true });
  assert.equal(p.name, 'x');
  assert.deepEqual(p.tiny, [1], 'only the longest list is cut');
  const next = pageResult(long, { limit: 100, offset: 350 });
  assert.equal(next.rows.length, 50);
  assert.equal(next.rows[0].i, 350);
  assert.equal(next.paging.truncated, false);
  const asked = pageResult(small, { limit: 2 });
  assert.deepEqual(asked.a, [1, 2]);
  assert.equal(asked.paging.total, 3);
  assert.deepEqual(pageResult([1, 2, 3, 4], { limit: 2 }), { items: [1, 2], paging: { key: null, total: 4, offset: 0, limit: 2, truncated: true } });
  assert.equal(pageResult('text'), 'text', 'a value that is not a list or an object has nothing to page');
});

test('T137 e: a wrong argument is refused before any program starts', async () => {
  const never = { nodePath: '/nonexistent/node', mgPath: '/nonexistent/mg.mjs' }; // if a program were started the answer would be "ENOENT", not the reason
  for (const [name, args, reason] of [
    ['mg_features_show', { id: '../x' }, /plain feature id/],
    ['mg_features_show', { id: '' }, /plain feature id/],
    ['mg_features_show', {}, /plain feature id/],
    ['mg_features_show', { id: 'a b' }, /plain feature id/],
    ['mg_hygiene', { limit: -1 }, /limit must be an integer/],
    ['mg_hygiene', { offset: 'x' }, /offset must be an integer/],
    ['mg_review', { days: 'x' }, /days must be an integer/],
    ['mg_review', { days: 1.5 }, /days must be an integer/],
    ['mg_conflicts', { similarity: 2 }, /similarity must be a number/],
    ['mg_status', { path: '/etc' }, /unknown argument: path/],
    ['mg_status', [], /arguments must be an object/],
    ['mg_nothing', {}, /unknown tool/],
  ]) {
    const r = await callScreenTool(name, args, never);
    assert.equal(r.isError, true, `${name} ${JSON.stringify(args)}`);
    assert.match(r.content[0].text, reason, `${name} ${JSON.stringify(args)}`);
  }
  assert.deepEqual(argvFor('mg_features_show', { id: 'engine-cli' }), ['features', 'show', 'engine-cli', '--json']);
  assert.deepEqual(argvFor('mg_review', { days: 90, top: 5 }), ['memory', 'review', '--days=90', '--top=5', '--json']);
});

test('T137: a command that fails or prints no JSON is an error result, not a crash, and a missing tool is not a tool', async () => {
  const f = fixture();
  try {
    const bad = await callScreenTool('mg_status', {}, { env: { PATH: process.env.PATH, HOME: f.home, MG_MEMORY_VAULTS_FILE: path.join(f.root, 'nope', 'vaults.yaml') } });
    assert.ok(bad.content[0].text.length > 0);
    const slow = await callScreenTool('mg_tools_list', {}, { env: f.env, timeoutMs: 1 });
    assert.equal(slow.isError, true);
    assert.match(slow.content[0].text, /did not answer within/);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('T137 g: the real stdio server lists 35 tools and answers a screen tool and a memory tool in one session', async () => {
  const f = fixture();
  const serve = path.resolve(path.dirname(MG_PATH), '..', 'memory-core', 'serve.mjs');
  const child = spawn(process.execPath, [serve], { env: { ...f.env, MG_MEMORY_REFRESH_MS: '600000' }, stdio: ['pipe', 'pipe', 'pipe'] });
  try {
    const lines = [];
    let pending = '';
    child.stdout.on('data', (d) => { pending += d; let i; while ((i = pending.indexOf('\n')) >= 0) { lines.push(JSON.parse(pending.slice(0, i))); pending = pending.slice(i + 1); } });
    const ask = async (id, method, params) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      for (let t = 0; t < 600; t++) { const hit = lines.find((m) => m.id === id); if (hit) return hit; await new Promise((r) => setTimeout(r, 50)); }
      throw new Error(`no answer to ${method}`);
    };
    await ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    const list = (await ask(2, 'tools/list', {})).result.tools;
    assert.equal(list.length, 37, list.map((t) => t.name).join(',')); // plan-exempt — plans/261208-progress-log/plan.md (Phase 1, T164)
    const status = await ask(3, 'tools/call', { name: 'mg_status', arguments: {} });
    assert.ok(!status.result.isError, JSON.stringify(status.result));
    assert.deepEqual(stable(JSON.parse(status.result.content[0].text)), stable(direct(['memory', 'status', '--json'], f.env)));
    const search = await ask(4, 'tools/call', { name: 'memory_search', arguments: { query: 'billing invoice' } });
    assert.ok(!search.result.isError, JSON.stringify(search.result).slice(0, 200));
    const refused = await ask(5, 'tools/call', { name: 'mg_features_show', arguments: { id: '../etc' } });
    assert.equal(refused.result.isError, true);
  } finally { child.kill('SIGKILL'); fs.rmSync(f.root, { recursive: true, force: true }); }
});

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, threshold T142): found by the engine CI on one of its three Node jobs: a long answer with Vietnamese letters came back with U+FFFD where a three-byte letter fell on the edge of two pipe chunks.
test('T142 a: a long answer made of three-byte characters comes back exactly, whatever the size of the chunks of the pipe', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-utf8-')));
  try {
    const fake = path.join(root, 'fake-mg.mjs');
    // 300,000 bytes written in one go: the pipe hands them over in pieces of about 64 KiB, and 65,536 is not a multiple of 3
    fs.writeFileSync(fake, `process.stdout.write(JSON.stringify({ s: 'ọ'.repeat(100000) }) + '\\n');\n`);
    const r = await callScreenTool('mg_status', {}, { mgPath: fake, env: { PATH: process.env.PATH } });
    assert.ok(!r.isError, r.content?.[0]?.text?.slice(0, 200));
    const got = JSON.parse(r.content[0].text).s;
    assert.equal(got.length, 100000);
    assert.equal(got.includes('\uFFFD'), false, 'a character was cut in two');
    assert.equal(got, 'ọ'.repeat(100000));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// plan-exempt — plans/261218-jit-pointer/plan.md (Phase 2, T8). living-docs-exempt — see the plan
// A host with tool search matches a tool by its name and description. Before this change the description of the two tools below said which screen they mirror and never
// when to call them, so an agent about to run an unknown tool had no reason to reach for the list of what is already known.
test('T8: the tools that say what is already known are described by the situation in which to call them, in the first sentence after the fixed prefix', () => {
  const byName = Object.fromEntries(SCREEN_TOOL_DEFS.map((t) => [t.name, t.description]));
  assert.match(byName.mg_tools_list, /^Read only\. Changes nothing\. Call it before you install or run a tool[^.]*\./);
  assert.match(byName.mg_skills_board, /^Read only\. Changes nothing\. Call it before you rely on a kept skill[^.]*\./);
  for (const name of ['mg_tools_list', 'mg_skills_board']) {
    assert.match(byName[name], /Returns what the app shows for/, `${name} still says what it returns`);
    assert.ok(byName[name].length < 2048, `${name}: ${byName[name].length}`);
  }
  const others = SCREEN_TOOL_DEFS.filter((t) => !['mg_tools_list', 'mg_skills_board'].includes(t.name) && /^Read only/.test(t.description));
  assert.equal(others.length, 14, 'sixteen read tools, two of them rewritten');
  for (const t of others) assert.doesNotMatch(t.description, /Call it/, `${t.name} keeps its text`);
});
