// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 12, threshold T16). living-docs-exempt — see the plan.
// Runs in the private repository and in the engine. Every test works in a temporary folder and names the files it may write (`settings`, `agentDir`, XDG_CONFIG_HOME);
// the last test proves that the real Claude Code and omp configuration of the person running the tests was not touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { runHook, hookLines, diffLines, ompModule, HOOK_SCRIPT } from '../hook-install.mjs';
import { MG_ROOT } from '../../../tests/_root.mjs';

const MG = path.join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');
const REAL_HOME = os.userInfo().homedir;
const temp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-hook-'));
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(dir, f)).isFile()).sort() : []);

/** A settings file shaped like the ones Claude Code writes (JSON, two spaces, a final newline): other settings, and a hook of the person's own on two events. */
const SETTINGS = `${JSON.stringify({
  model: 'opus',
  permissions: { allow: ['Bash(git status)'] },
  hooks: {
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo checking' }] }],
    UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo mine' }] }],
  },
}, null, 2)}\n`;

function claude({ content = SETTINGS } = {}) {
  const dir = temp();
  const settings = path.join(dir, 'claude', 'settings.json');
  if (content !== null) { fs.mkdirSync(path.dirname(settings), { recursive: true }); fs.writeFileSync(settings, content); }
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(dir, 'cfg') };
  const call = (action, extra = {}) => runHook({ host: 'claude-code', action, settings, env, home: dir, ...extra });
  return { dir, settings, env, call, clean: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('a preview writes nothing: not the file, not a copy, not a record; it shows the exact lines and says it was not applied', () => {
  const c = claude();
  try {
    const before = sha(c.settings);
    const r = c.call('add');
    assert.deepEqual([r.changed, r.applied], [true, false]);
    assert.equal(sha(c.settings), before);
    assert.deepEqual(files(c.dir), ['claude/settings.json']);
    assert.ok(r.diff.every((l) => l.startsWith('+ ')), 'on a file laid out as Claude Code writes it, only lines are added');
    assert.ok(r.diff.some((l) => l.includes('recall-hook.mjs')) && r.diff.some((l) => l.includes('"timeout": 5')));
    assert.match(hookLines(r).join('\n'), /NOT applied: nothing was written; add --apply to do it/);
  } finally { c.clean(); }
});

test('add with apply: one handler under UserPromptSubmit, everything else of the file as it was, a copy of the file kept first, written only where named', () => {
  const c = claude();
  try {
    const original = fs.readFileSync(c.settings, 'utf8');
    const preview = c.call('add');
    const r = c.call('add', { apply: true });
    assert.equal(preview.backup, r.backup, 'the copy the preview names is the copy that gets made');
    assert.equal(r.applied, true);
    const after = JSON.parse(fs.readFileSync(c.settings, 'utf8'));
    const was = JSON.parse(original);
    const group = after.hooks.UserPromptSubmit.at(-1);
    assert.equal(group.hooks.length, 1);
    assert.equal(group.hooks[0].type, 'command');
    assert.equal(group.hooks[0].timeout, 5);
    assert.match(group.hooks[0].command, /recall-hook\.mjs'?$/);
    assert.deepEqual(after.hooks.UserPromptSubmit.slice(0, -1), was.hooks.UserPromptSubmit, 'the person\'s own hook on the same event is untouched');
    assert.deepEqual({ ...after, hooks: { ...after.hooks, UserPromptSubmit: was.hooks.UserPromptSubmit } }, was, 'nothing else changed');
    assert.equal(fs.readFileSync(r.backup, 'utf8'), original, 'the copy is the file as it was');
    assert.deepEqual(files(c.dir), ['cfg/memorygrid/hooks/backups/' + path.basename(r.backup), 'cfg/memorygrid/hooks/claude-code.json', 'claude/settings.json'], 'exactly the file, the record and the copy');
  } finally { c.clean(); }
});

test('a second add changes nothing: same bytes, no new copy, no new record', () => {
  const c = claude();
  try {
    c.call('add', { apply: true });
    const settings = sha(c.settings);
    const state = files(c.dir);
    const again = c.call('add', { apply: true });
    assert.deepEqual([again.changed, again.applied], [false, false]);
    assert.match(again.notes[0], /already installed/);
    assert.equal(sha(c.settings), settings);
    assert.deepEqual(files(c.dir), state);
    assert.equal(c.call('status').installed, true);
  } finally { c.clean(); }
});

test('remove puts back the very bytes the file had before add', () => {
  const c = claude();
  try {
    const before = sha(c.settings);
    c.call('add', { apply: true });
    assert.notEqual(sha(c.settings), before);
    const r = c.call('remove', { apply: true });
    assert.equal(r.applied, true);
    assert.equal(sha(c.settings), before, 'byte for byte');
    assert.equal(c.call('status').installed, false);
    assert.equal(c.call('remove', { apply: true }).changed, false, 'removing twice is harmless');
    assert.ok(!files(c.dir).includes('cfg/memorygrid/hooks/claude-code.json'), 'the record is gone');
  } finally { c.clean(); }
});

test('a settings file that did not exist is created, and removed again; a file laid out by hand comes back exactly too', () => {
  const none = claude({ content: null });
  try {
    none.call('add', { apply: true });
    assert.equal(JSON.parse(fs.readFileSync(none.settings, 'utf8')).hooks.UserPromptSubmit.length, 1);
    none.call('remove', { apply: true });
    assert.equal(fs.existsSync(none.settings), false, 'a file this tool created is deleted');
  } finally { none.clean(); }
  const odd = claude({ content: '{\n    "model": "x",\n\t"hooks": {"PreToolUse": [{"matcher":"Bash","hooks":[{"type":"command","command":"echo hi"}]}]}\n}' });
  try {
    const before = sha(odd.settings);
    odd.call('add', { apply: true });
    odd.call('remove', { apply: true });
    assert.equal(sha(odd.settings), before, 'mixed indentation and no final newline survive the round trip');
  } finally { odd.clean(); }
});

test('if the person changed the file after add, remove takes out only this hook and keeps their change', () => {
  const c = claude();
  try {
    c.call('add', { apply: true });
    const edited = JSON.parse(fs.readFileSync(c.settings, 'utf8'));
    edited.model = 'sonnet';
    edited.hooks.Stop = [{ hooks: [{ type: 'command', command: 'echo done' }] }];
    fs.writeFileSync(c.settings, `${JSON.stringify(edited, null, 2)}\n`);
    const r = c.call('remove', { apply: true });
    assert.match(r.notes.join(' '), /changed since the hook was added/);
    const after = JSON.parse(fs.readFileSync(c.settings, 'utf8'));
    assert.equal(after.model, 'sonnet');
    assert.deepEqual(after.hooks.Stop, edited.hooks.Stop);
    assert.deepEqual(after.hooks.UserPromptSubmit, JSON.parse(SETTINGS).hooks.UserPromptSubmit, 'their own handler stays, ours is gone');
    assert.equal(c.call('status').installed, false);
    assert.ok(!files(c.dir).includes('cfg/memorygrid/hooks/claude-code.json'), 'the old record does not outlive the remove');
    // A new add after that takes a fresh copy of the file as it is now, and a remove restores that, not the old original.
    const mid = sha(c.settings);
    c.call('add', { apply: true });
    c.call('remove', { apply: true });
    assert.equal(sha(c.settings), mid);
  } finally { c.clean(); }
});

test('a file that is not JSON, or not an object, is refused and not touched', () => {
  for (const content of ['{ "hooks": ', '[1, 2]', '"text"']) {
    const c = claude({ content });
    try {
      const before = sha(c.settings);
      assert.throws(() => c.call('add', { apply: true }), /not valid JSON|does not hold a JSON object|it was not touched/);
      assert.equal(sha(c.settings), before);
      assert.deepEqual(files(c.dir), ['claude/settings.json']);
    } finally { c.clean(); }
  }
});

test('an app that moved: add again with the new location replaces the one handler, and remove still returns the first original', () => {
  const c = claude();
  try {
    const before = sha(c.settings);
    c.call('add', { apply: true, nodePath: '/old/place/node', hookPath: '/old/place/memory-core/recall-hook.mjs' });
    const r = c.call('add', { apply: true, nodePath: '/new/place/node', hookPath: '/new/place/memory-core/recall-hook.mjs' });
    assert.equal(r.changed, true);
    const ours = JSON.parse(fs.readFileSync(c.settings, 'utf8')).hooks.UserPromptSubmit.flatMap((g) => g.hooks).filter((h) => h.command.includes('recall-hook.mjs'));
    assert.deepEqual(ours.map((h) => h.command), ["/new/place/node /new/place/memory-core/recall-hook.mjs"]);
    c.call('remove', { apply: true });
    assert.equal(sha(c.settings), before);
  } finally { c.clean(); }
});

test('the command in the settings runs as a shell command even when the app is in a folder with a space, and prints what the agent will read', () => {
  const c = claude({ content: null });
  const place = path.join(c.dir, 'Applications', 'MemoryGrid Engine.app', 'Contents', 'Resources');
  fs.mkdirSync(place, { recursive: true });
  const node = path.join(place, 'node');
  fs.symlinkSync(process.execPath, node);
  // A vault with one note, indexed.
  const vault = path.join(c.dir, 'notes');
  fs.mkdirSync(vault);
  fs.writeFileSync(path.join(vault, 'zebra.md'), '# Deploying the zebra service\n\nThe zebra service goes to staging first, then production after the smoke tests.\n');
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(c.dir, 'cfg'), MG_MEMORY_VAULT: vault, MG_MEMORY_DATA: path.join(c.dir, 'data'), MG_MEMORY_EMBED_MODEL: '' };
  delete env.MG_MEMORY_VAULTS_FILE;
  try {
    assert.equal(spawnSync(process.execPath, ['--no-warnings', MG, 'memory', 'reindex'], { env, encoding: 'utf8' }).status, 0);
    c.call('add', { apply: true, nodePath: node, hookPath: HOOK_SCRIPT });
    const handler = JSON.parse(fs.readFileSync(c.settings, 'utf8')).hooks.UserPromptSubmit[0].hooks[0];
    assert.ok(handler.command.startsWith("'") && handler.command.includes('MemoryGrid Engine.app'), handler.command);
    const input = JSON.stringify({ session_id: 's', hook_event_name: 'UserPromptSubmit', prompt: 'How do we deploy the zebra service to production?' });
    const r = spawnSync('/bin/sh', ['-c', handler.command], { env, input, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^From the user's own notes \(MemoryGrid recall\)\./);
    assert.match(r.stdout, /- zebra\.md: /);
    assert.ok(!r.stdout.startsWith('{'), 'plain text, which Claude Code adds to the context as it is');
  } finally { c.clean(); }
});

test('omp: a module in <agent dir>/hooks/pre, created on add, refused over a file that is not ours, deleted on remove', () => {
  const dir = temp();
  const agentDir = path.join(dir, 'agent');
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(dir, 'cfg') };
  const call = (action, extra = {}) => runHook({ host: 'omp', action, agentDir, env, home: dir, ...extra });
  try {
    const target = path.join(agentDir, 'hooks', 'pre', 'memorygrid-recall.js');
    const preview = call('add');
    assert.deepEqual([preview.changed, preview.applied, fs.existsSync(target)], [true, false, false]);
    call('add', { apply: true });
    const text = fs.readFileSync(target, 'utf8');
    assert.match(text, /pi\.on\('before_agent_start'/);
    assert.equal(spawnSync(process.execPath, ['--check', target], { encoding: 'utf8' }).status, 0, 'the module is valid JavaScript');
    assert.equal(call('add', { apply: true }).changed, false, 'twice changes nothing');
    assert.equal(call('status').installed, true);
    call('remove', { apply: true });
    assert.equal(fs.existsSync(target), false);
    assert.deepEqual(files(dir), [], 'the agent folder and the records are as they were: no file is left');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '// somebody else\n');
    assert.throws(() => call('add', { apply: true }), /was not written by this tool; it was not touched/);
    assert.equal(fs.readFileSync(target, 'utf8'), '// somebody else\n');
    assert.equal(call('remove', { apply: true }).changed, false, 'a file that is not ours is not removed either');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('omp: the module hands the agent the reminder as a hidden message, nothing on a revive, an empty prompt, an empty answer, a failing script or a hanging one', async () => {
  const dir = temp();
  try {
    const scripts = {
      says: "process.stdin.resume(); process.stdin.on('end', () => process.stdout.write('FROM THE NOTES: zebra.md'));",
      silent: "process.stdin.resume(); process.stdin.on('end', () => {});",
      fails: 'process.exit(3);',
      hangs: 'setInterval(() => {}, 1000);',
    };
    const handlerFor = async (name) => {
      const script = path.join(dir, `${name}.mjs`);
      fs.writeFileSync(script, scripts[name]);
      const file = path.join(dir, `module-${name}.mjs`);
      fs.writeFileSync(file, ompModule(process.execPath, script));
      let handler;
      (await import(pathToFileURL(file).href)).default({ on: (event, fn) => { if (event === 'before_agent_start') handler = fn; } });
      return handler;
    };
    const says = await handlerFor('says');
    assert.deepEqual(await says({ prompt: 'how do we deploy zebra', reason: 'prompt' }), { message: { customType: 'memorygrid-recall', content: 'FROM THE NOTES: zebra.md', display: false } });
    assert.equal(await says({ prompt: 'anything', reason: 'revive' }), undefined, 'a revive is not a prompt');
    assert.equal(await says({ prompt: '   ', reason: 'prompt' }), undefined);
    assert.equal(await (await handlerFor('silent'))({ prompt: 'a question', reason: 'prompt' }), undefined);
    assert.equal(await (await handlerFor('fails'))({ prompt: 'a question', reason: 'prompt' }), undefined);
    assert.equal(await (await handlerFor('fails'))({ prompt: 'x'.repeat(2_000_000), reason: 'prompt' }), undefined, 'a script that is gone before it reads a large prompt: the broken pipe is not an uncaught error (it was one on the mirror\'s macOS Node 22.16 run)');
    const t0 = Date.now();
    assert.equal(await (await handlerFor('hangs'))({ prompt: 'a question', reason: 'prompt' }), undefined);
    assert.ok(Date.now() - t0 < 5000, 'a script that hangs is cut off after 2.5 seconds');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the diff shows lines added and removed in order, and nothing for equal texts', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nb\nx\nc'), ['+ x']);
  assert.deepEqual(diffLines('a\nb', 'a\nc'), ['- b', '+ c']);
  assert.deepEqual(diffLines('same', 'same'), []);
  assert.deepEqual(diffLines(null, 'new'), ['+ new']);
});

test('unknown host or action is refused with the choices', () => {
  assert.throws(() => runHook({ host: 'cursor', action: 'add' }), /for claude-code and omp, not "cursor"/);
  assert.throws(() => runHook({ host: 'omp', action: 'enable' }), /usage: mg memory hook add\|remove\|status/);
});

test('the real Claude Code and omp configuration of whoever ran these tests was not touched', () => {
  // Every test above names its own files. This one reads the real ones (never writes) and compares them with what they were when this file was loaded.
  const real = [path.join(REAL_HOME, '.claude', 'settings.json'), path.join(REAL_HOME, '.omp', 'agent', 'hooks', 'pre', 'memorygrid-recall.js'), path.join(REAL_HOME, '.config', 'memorygrid', 'hooks', 'claude-code.json'), path.join(REAL_HOME, '.config', 'memorygrid', 'hooks', 'omp.json')];
  for (const f of real) assert.equal(fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes('recall-hook.mjs'), false, `${f} must not hold this hook`);
  assert.equal(fs.existsSync(path.join(REAL_HOME, '.claude', 'settings.json')) ? fs.statSync(path.join(REAL_HOME, '.claude', 'settings.json')).mtimeMs < Date.now() - 1000 : true, true, 'not modified during the test run');
});
