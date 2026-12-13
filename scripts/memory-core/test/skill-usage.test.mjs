// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 11b, threshold T17). living-docs-exempt — see the plan.
// The skill usage log and the hook that writes it. Every test writes into a temporary folder through MG_SKILL_USAGE_FILE, XDG_CONFIG_HOME or `settings`/`agentDir`.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { usageFromClaudeEvent, skillOfOmpRead, appendUsage } from '../skill-usage.mjs';
import { readUsage } from '../skill-board.mjs';
import { runHook } from '../hook-install.mjs';

const HOOK = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'usage-hook.mjs');
const temp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-usage-'));
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

test('Claude Code: the Skill tool succeeding or failing, and a typed /name, are uses; nothing else is', () => {
  assert.deepEqual(usageFromClaudeEvent({ hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: 'deciboard', args: 'secret words' } }), { skill: 'deciboard', status: 'ok', source: 'claude-code' });
  assert.deepEqual(usageFromClaudeEvent({ hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: '/git-create-worktree' } }), { skill: 'git-create-worktree', status: 'ok', source: 'claude-code' });
  const fail = usageFromClaudeEvent({ hook_event_name: 'PostToolUseFailure', tool_name: 'Skill', tool_input: { skill: 'x' }, error: 'e'.repeat(500) });
  assert.equal(fail.status, 'fail');
  assert.equal(fail.error.length, 200, 'the error is cut at 200 characters');
  assert.deepEqual(usageFromClaudeEvent({ hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: 'my-plugin:review', command_args: 'a b', prompt: '/my-plugin:review a b' }), { skill: 'my-plugin:review', status: 'ok', source: 'claude-code' });
  for (const other of [
    { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } },
    { hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: 'x' } },
    { hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { skill: 'x' } },
    { hook_event_name: 'UserPromptExpansion', expansion_type: 'mcp_prompt', command_name: 'x' },
    { hook_event_name: 'UserPromptSubmit', prompt: '/deploy' },
    { hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: {} },
    { hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: '../../etc/passwd' } },
    { hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: 'has space' } },
    { hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: '' } },
    null,
    'text',
  ]) assert.equal(usageFromClaudeEvent(other), null, JSON.stringify(other));
});

test('omp: a read of skill://<name> or its SKILL.md is a use; another tool, another scheme, a file inside the skill and a bad name are not', () => {
  assert.equal(skillOfOmpRead('read', { path: 'skill://pdf' }), 'pdf');
  assert.equal(skillOfOmpRead('read', { path: 'skill://pdf/SKILL.md' }), 'pdf');
  assert.equal(skillOfOmpRead('read', { path: 'skill://pdf/references/tables.md' }), null);
  assert.equal(skillOfOmpRead('read', { path: '/Users/x/.agents/skills/pdf/SKILL.md' }), null);
  assert.equal(skillOfOmpRead('bash', { path: 'skill://pdf' }), null);
  assert.equal(skillOfOmpRead('read', { path: 'skill://../x' }), null);
  assert.equal(skillOfOmpRead('read', {}), null);
  assert.equal(skillOfOmpRead('read', undefined), null);
});

test('the log line holds exactly skill, status, timestamp and source (and the error of a failure): nothing the entry carried beyond that', () => {
  const dir = temp();
  const file = path.join(dir, 'deep', 'u.jsonl');
  appendUsage(file, { skill: 's', status: 'ok', source: 'omp', prompt: 'PRIVATE', args: 'PRIVATE', answer: 'PRIVATE' }, new Date('2026-12-04T01:02:03.000Z'));
  appendUsage(file, { skill: 's', status: 'fail', source: 'omp', error: 'boom' }, new Date('2026-12-04T01:02:04.000Z'));
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines[0], { skill: 's', status: 'ok', timestamp: '2026-12-04T01:02:03.000Z', source: 'omp' });
  assert.deepEqual(lines[1], { skill: 's', status: 'fail', timestamp: '2026-12-04T01:02:04.000Z', source: 'omp', error: 'boom' });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readUsage(file).usage.s, { totalRuns: 2, successRuns: 1, failRuns: 1, lastUsed: '2026-12-04T01:02:04.000Z', lastStatus: 'fail', recentErrors: ['boom'] }, 'what the log holds is what the board counts');
  fs.rmSync(dir, { recursive: true });
});

const runScript = (input, env) => spawnSync(process.execPath, [HOOK], { input, env: { PATH: process.env.PATH, HOME: '/tmp/c-iso', ...env }, encoding: 'utf8', timeout: 15000 });

test('the hook command writes a line for a skill use and is silent, with exit 0, for everything else', () => {
  const dir = temp();
  const file = path.join(dir, 'u.jsonl');
  const ev = (o) => JSON.stringify(o);
  let r = runScript(ev({ hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: 'deciboard' } }), { MG_SKILL_USAGE_FILE: file });
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).skill, 'deciboard');
  const size = fs.statSync(file).size;
  for (const [input, env] of [
    [ev({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }), {}],
    ['not json', {}],
    ['', {}],
    [ev({ hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: 'x' } }), { MG_SKILL_USAGE: 'off' }],
  ]) {
    r = runScript(input, { MG_SKILL_USAGE_FILE: file, ...env });
    assert.deepEqual([r.status, r.stdout], [0, ''], input);
    assert.equal(fs.statSync(file).size, size, `nothing was added for: ${input}`);
  }
  // a log that cannot be written (its folder is a file) is still exit 0 and silence
  fs.writeFileSync(path.join(dir, 'blocker'), 'x');
  r = runScript(ev({ hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: 'x' } }), { MG_SKILL_USAGE_FILE: path.join(dir, 'blocker', 'u.jsonl') });
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
  fs.rmSync(dir, { recursive: true });
});

function host() {
  const dir = temp();
  const settings = path.join(dir, 'claude', 'settings.json');
  const original = `${JSON.stringify({ model: 'opus', hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }], UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }, null, 2)}\n`;
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, original);
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(dir, 'cfg') };
  const call = (action, kind, extra = {}) => runHook({ host: 'claude-code', action, kind, settings, env, home: dir, ...extra });
  return { dir, settings, original, call, env, clean: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('installer, Claude Code, usage kind: three handlers (Skill success, Skill failure, typed command), the person\'s own hooks untouched, a second add changes nothing, remove gives the bytes back', () => {
  const h = host();
  try {
    const preview = h.call('add', 'usage');
    assert.deepEqual([preview.changed, preview.applied], [true, false]);
    assert.equal(fs.readFileSync(h.settings, 'utf8'), h.original, 'a preview writes nothing');
    const r = h.call('add', 'usage', { apply: true });
    assert.equal(preview.backup, r.backup);
    const after = JSON.parse(fs.readFileSync(h.settings, 'utf8'));
    const mine = (event) => after.hooks[event].filter((g) => g.hooks.some((x) => x.command.includes('usage-hook.mjs')));
    assert.equal(mine('PostToolUse').length, 1);
    assert.equal(mine('PostToolUse')[0].matcher, 'Skill');
    assert.equal(mine('PostToolUseFailure')[0].matcher, 'Skill');
    assert.equal(mine('UserPromptExpansion')[0].matcher, undefined);
    assert.deepEqual(after.hooks.PostToolUse.find((g) => g.matcher === 'Bash'), { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] });
    assert.deepEqual(after.hooks.UserPromptSubmit, [{ hooks: [{ type: 'command', command: 'echo mine' }] }], 'the usage kind does not touch UserPromptSubmit');
    const same = h.call('add', 'usage', { apply: true });
    assert.deepEqual([same.changed, same.applied], [false, false]);
    assert.equal(h.call('status', 'usage').installed, true);
    assert.equal(h.call('status', 'recall').installed, false, 'the recall hook is a separate switch');
    h.call('remove', 'usage', { apply: true });
    assert.equal(fs.readFileSync(h.settings, 'utf8'), h.original);
  } finally { h.clean(); }
});

test('the two kinds are independent: remove either first and the other stays; after both are gone the settings mean what they meant before (the bytes too when they come out in reverse order)', () => {
  const h = host();
  try {
    h.call('add', 'recall', { apply: true });
    const withRecall = fs.readFileSync(h.settings, 'utf8');
    h.call('add', 'usage', { apply: true });
    h.call('remove', 'usage', { apply: true });
    assert.equal(fs.readFileSync(h.settings, 'utf8'), withRecall, 'usage out first: back to exactly the file with only recall');
    h.call('remove', 'recall', { apply: true });
    assert.equal(fs.readFileSync(h.settings, 'utf8'), h.original, 'recall out second: back to the very first file');

    h.call('add', 'recall', { apply: true });
    h.call('add', 'usage', { apply: true });
    const r = h.call('remove', 'recall', { apply: true });
    assert.equal(r.applied, true);
    assert.equal(h.call('status', 'usage').installed, true, 'recall out first: the usage hook is still there');
    assert.equal(h.call('status', 'recall').installed, false);
    h.call('remove', 'usage', { apply: true });
    assert.deepEqual(JSON.parse(fs.readFileSync(h.settings, 'utf8')), JSON.parse(h.original), 'both gone: the same settings');
    const cfg = path.join(h.dir, 'cfg', 'memorygrid', 'hooks');
    assert.deepEqual(fs.readdirSync(cfg).filter((f) => f.endsWith('.json')), [], 'no record is left');
  } finally { h.clean(); }
});

test('an unknown kind is refused with the choices', () => {
  const h = host();
  try {
    assert.throws(() => h.call('add', 'telemetry'), /--kind must be one of: recall, usage/);
  } finally { h.clean(); }
});

test('installer, omp, usage kind: its own module next to the recall one; the handler writes a line for a read of a skill and nothing for other tools; a failed read is a fail', async () => {
  const dir = temp();
  try {
    const agentDir = path.join(dir, 'agent');
    const env = { ...process.env, XDG_CONFIG_HOME: path.join(dir, 'cfg') };
    const call = (action, kind, extra = {}) => runHook({ host: 'omp', action, kind, agentDir, env, home: dir, ...extra });
    const r = call('add', 'usage', { apply: true });
    assert.equal(r.file, path.join(agentDir, 'hooks', 'pre', 'memorygrid-skill-usage.js'));
    call('add', 'recall', { apply: true });
    assert.deepEqual(fs.readdirSync(path.join(agentDir, 'hooks', 'pre')).sort(), ['memorygrid-recall.js', 'memorygrid-skill-usage.js']);
    assert.equal(call('add', 'usage').changed, false, 'a second add changes nothing');

    const log = path.join(dir, 'u.jsonl');
    process.env.MG_SKILL_USAGE_FILE = log;
    let handler;
    (await import(pathToFileURL(r.file).href)).default({ on: (event, fn) => { if (event === 'tool_result') handler = fn; } });
    assert.equal(await handler({ toolName: 'read', input: { path: 'skill://pdf' }, isError: false }), undefined, 'it never changes a result');
    await handler({ toolName: 'read', input: { path: 'skill://pdf/SKILL.md' }, isError: true });
    await handler({ toolName: 'read', input: { path: '/etc/hosts' }, isError: false });
    await handler({ toolName: 'bash', input: { command: 'skill://pdf' }, isError: false });
    await handler(undefined);
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => [l.skill, l.status, l.source]), [['pdf', 'ok', 'omp'], ['pdf', 'fail', 'omp']]);
    delete process.env.MG_SKILL_USAGE_FILE;

    fs.writeFileSync(path.join(agentDir, 'hooks', 'pre', 'memorygrid-skill-usage.js'), '// somebody else\n');
    assert.throws(() => call('add', 'usage', { apply: true }), /not written by this tool/);
  } finally {
    delete process.env.MG_SKILL_USAGE_FILE;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the real Claude Code settings of the person running the tests were not touched', () => {
  const real = path.join(os.userInfo().homedir, '.claude', 'settings.json');
  if (!fs.existsSync(real)) return;
  const before = sha(real);
  const h = host();
  try {
    h.call('add', 'usage', { apply: true });
    h.call('remove', 'usage', { apply: true });
  } finally { h.clean(); }
  assert.equal(sha(real), before);
});
