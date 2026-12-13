// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 51, threshold T143). living-docs-exempt — test of the log of agent writes in scripts/memory-core/agent-write.mjs and screen-tools.mjs.
//
// The person is told when an agent applied a change, so the log must hold exactly the applied changes: not a preview, not a refusal, not a failed command.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { callScreenTool, MG_PATH } from '../screen-tools.mjs';
import { agentWriteLogPath, logAgentWrite, recentAgentWrites, setAgentWrite, LOG_KEEP, LOG_MAX } from '../agent-write.mjs';

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-agentlog-')));
  const home = path.join(root, 'home');
  const vault = path.join(root, 'vault');
  fs.mkdirSync(path.join(home, '.config', 'memorygrid'), { recursive: true });
  fs.mkdirSync(path.join(vault, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config', 'memorygrid', 'vaults.yaml'), `vaults:\n  - name: mine\n    path: ${JSON.stringify(vault)}\n`);
  for (const n of ['a', 'b']) {
    const p = path.join(vault, 'notes', `${n}.md`);
    fs.writeFileSync(p, `# ${n}\nold note ${n}\n`);
    fs.utimesSync(p, new Date('2024-01-01T01:01:00Z'), new Date('2024-01-01T01:01:00Z'));
  }
  return { root, home, vault, env: { PATH: process.env.PATH, HOME: home } };
}
const lines = (f) => (fs.existsSync(agentWriteLogPath(f.env, f.home)) ? fs.readFileSync(agentWriteLogPath(f.env, f.home), 'utf8').split('\n').filter(Boolean) : []);
const done = (f) => fs.rmSync(f.root, { recursive: true, force: true });

test('T143 a: one applied change is one line, with the tool, the time, the sentence, the way back, and a private file', async () => {
  const f = fixture();
  try {
    setAgentWrite(true, f.env, f.home);
    const r = await callScreenTool('mg_review_renew', { paths: ['notes/a.md', 'notes/b.md'], apply: true }, { env: f.env });
    assert.ok(!r.isError, r.content?.[0]?.text);
    const got = lines(f);
    assert.equal(got.length, 1);
    const e = JSON.parse(got[0]);
    assert.equal(e.tool, 'mg_review_renew');
    assert.equal(e.what, 'renewed 2 old note(s)');
    assert.equal(e.undo, 'mg_review_undo');
    assert.deepEqual(e.detail, { n: 2, ids: [] });
    assert.ok(!Number.isNaN(Date.parse(e.ts)) && Math.abs(Date.now() - Date.parse(e.ts)) < 60_000);
    assert.equal(fs.statSync(agentWriteLogPath(f.env, f.home)).mode & 0o777, 0o600);
    const undone = await callScreenTool('mg_review_undo', { apply: true }, { env: f.env });
    assert.ok(!undone.isError, undone.content?.[0]?.text);
    assert.equal(lines(f).length, 2);
    assert.equal(JSON.parse(lines(f)[1]).tool, 'mg_review_undo');
  } finally { done(f); }
});

test('T143 b: a preview, a refusal, a bad argument and a failing command leave no line', async () => {
  const f = fixture();
  try {
    await callScreenTool('mg_review_renew', { paths: ['notes/a.md'] }, { env: f.env }); // preview
    await callScreenTool('mg_review_renew', { paths: ['notes/a.md'], apply: true }, { env: f.env }); // flag off: refused
    setAgentWrite(true, f.env, f.home);
    await callScreenTool('mg_review_renew', { paths: ['../a.md'], apply: true }, { env: f.env }); // bad argument
    await callScreenTool('mg_brain_preset_add', { ids: ['no-such-preset'], apply: true }, { env: f.env }); // the command refuses
    await callScreenTool('mg_brain_undo', { apply: true }, { env: f.env }); // nothing to undo: the command refuses
    assert.deepEqual(lines(f), []);
  } finally { done(f); }
});

test('T143 c: status says the last changes, newest first, at most five, and skips a broken line', () => {
  const f = fixture();
  try {
    const file = agentWriteLogPath(f.env, f.home);
    for (let i = 1; i <= 7; i++) logAgentWrite({ tool: 'mg_review_renew', what: `renewed ${i} old note(s)`, undo: 'mg_review_undo', detail: { n: i, ids: [] } }, f.env, f.home, new Date(Date.UTC(2026, 11, 8, 10, i)));
    fs.appendFileSync(file, 'this is not json\n{"ts":5}\n');
    const out = spawnSync(process.execPath, [MG_PATH, 'memory', 'agent-write', 'status', '--json'], { env: f.env, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    const s = JSON.parse(out.stdout);
    assert.equal(s.on, false);
    assert.equal(s.recent.length, 5);
    assert.deepEqual(s.recent.map((r) => r.detail.n), [7, 6, 5, 4, 3]);
    assert.equal(recentAgentWrites(2, f.env, f.home).length, 2);
    assert.deepEqual(recentAgentWrites(5, { ...f.env, HOME: path.join(f.root, 'nowhere') }), [], 'no file is no change');
  } finally { done(f); }
});

test('T143 d: a long log is cut to the newest lines', () => {
  const f = fixture();
  try {
    for (let i = 1; i <= LOG_MAX + 1; i++) logAgentWrite({ tool: 'mg_review_renew', what: `n${i}`, undo: '', detail: { n: i, ids: [] } }, f.env, f.home);
    const got = lines(f);
    assert.equal(got.length, LOG_KEEP);
    assert.equal(JSON.parse(got.at(-1)).detail.n, LOG_MAX + 1, 'the newest is kept');
    assert.equal(JSON.parse(got[0]).detail.n, LOG_MAX + 2 - LOG_KEEP, 'the oldest kept is the one that makes the count');
  } finally { done(f); }
});

test('T143 e: when the log cannot be written the change still stands and the answer says so', async () => {
  const f = fixture();
  try {
    setAgentWrite(true, f.env, f.home);
    fs.mkdirSync(agentWriteLogPath(f.env, f.home)); // a folder where the file should be: appending fails
    const r = await callScreenTool('mg_review_renew', { paths: ['notes/a.md'], apply: true }, { env: f.env });
    assert.ok(!r.isError, 'the change was made, so the call did not fail');
    assert.equal(JSON.parse(r.content[0].text).apply, true);
    assert.equal(r.content.length, 2);
    assert.match(r.content[1].text, /could not be written in the log/);
  } finally { done(f); }
});
