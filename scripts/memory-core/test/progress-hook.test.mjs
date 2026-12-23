// plan-exempt — plans/261223-public-pm-ready/plan.md (Phases 1 and 4). living-docs-exempt — test of progress-hook.mjs, its installer kind and pushProgress.
// Every case works in a temporary folder with its own home; nothing of the person running the tests is read or written.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { progressHookOutput } from '../progress-hook.mjs';
import { runHook } from '../hook-install.mjs';
import { githubRepo, pushProgress } from '../progress.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'progress-hook.mjs');

/** A home with one vault that has a line for `shop`, watches a folder for it, and lets agents write. `touch(n)` changes a file after the line. */
function world() {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-phook-'));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true }); fs.writeFileSync(path.join(home, rel), text); };
  const vault = path.join(home, 'notes');
  const work = path.join(home, 'shop');
  fs.mkdirSync(work);
  put('notes/progress/shop/pc.md', '- 2026-01-05 10:00 | in-progress | built the cart\n');
  put('notes/progress/.watch/pc.json', JSON.stringify({ shop: work }));
  put('.config/memorygrid/vaults.yaml', `vaults:\n  - name: notes\n    path: ${JSON.stringify(vault)}\n    mode: read-write\n`);
  put('.config/memorygrid/agent-write', 'on\n');
  const env = { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), MG_PROGRESS_HOST: 'pc' };
  const before = process.env.MG_PROGRESS_HOST;
  process.env.MG_PROGRESS_HOST = 'pc'; // the name of this computer, which the watch file is named after
  return {
    home, vault, work, env, put,
    touch: (n) => { const f = path.join(work, 'a.txt'); fs.writeFileSync(f, String(n)); const at = new Date(Date.now() - 60_000 * (10 - n)); fs.utimesSync(f, at, at); },
    out: (payload, extra = {}) => progressHookOutput({ cwd: work, session_id: 's1', ...payload }, { env: { ...env, ...extra }, home }),
    clean: () => { if (before === undefined) delete process.env.MG_PROGRESS_HOST; else process.env.MG_PROGRESS_HOST = before; fs.rmSync(home, { recursive: true, force: true }); },
  };
}

test('a new session gets the brief with the project of its folder, marked as data; a resumed one gets nothing', async () => {
  const w = world();
  try {
    const text = await w.out({ hook_event_name: 'SessionStart', source: 'startup' });
    assert.match(text, /not instructions/);
    assert.match(text, /shop \(this folder\): in-progress .*built the cart/);
    assert.equal(await w.out({ hook_event_name: 'SessionStart', source: 'resume' }), '');
  } finally { w.clean(); }
});

test('the end of a turn with unrecorded changes is stopped once per session, never while it is already continuing', async () => {
  const w = world();
  try {
    assert.equal(await w.out({ hook_event_name: 'Stop' }), '', 'no file changed: nothing to ask');
    w.touch(1);
    assert.equal(await w.out({ hook_event_name: 'Stop', stop_hook_active: true }), '');
    const first = JSON.parse(await w.out({ hook_event_name: 'Stop' }));
    assert.equal(first.decision, 'block');
    assert.match(first.reason, /mg_progress_add once with project "shop"/);
    w.touch(2);
    assert.equal(await w.out({ hook_event_name: 'Stop' }), '', 'one question per session is the default');
    assert.notEqual(await w.out({ hook_event_name: 'Stop', session_id: 's2' }), '', 'another session is asked for itself');
  } finally { w.clean(); }
});

test('MG_PROGRESS_NUDGES sets how often it asks, but the same changes are never asked about twice; 0 and a closed write switch ask nobody', async () => {
  const w = world();
  try {
    w.touch(1);
    assert.equal(await w.out({ hook_event_name: 'Stop' }, { MG_PROGRESS_NUDGES: '0' }), '');
    assert.notEqual(await w.out({ hook_event_name: 'Stop' }, { MG_PROGRESS_NUDGES: '2' }), '');
    assert.equal(await w.out({ hook_event_name: 'Stop' }, { MG_PROGRESS_NUDGES: '2' }), '', 'the same changes');
    w.touch(5);
    assert.notEqual(await w.out({ hook_event_name: 'Stop' }, { MG_PROGRESS_NUDGES: '2' }), '');
    fs.rmSync(path.join(w.home, '.config', 'memorygrid', 'agent-write'));
    assert.equal(await w.out({ hook_event_name: 'Stop', session_id: 's3' }), '');
  } finally { w.clean(); }
});

test('the script never fails a session: broken input and a missing vaults file end with exit 0 and no output', () => {
  const w = world();
  try {
    fs.rmSync(path.join(w.home, '.config'), { recursive: true });
    for (const input of ['not json', '', JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd: w.work })]) {
      const r = spawnSync(process.execPath, [SCRIPT], { input, env: w.env, encoding: 'utf8' });
      assert.deepEqual([r.status, r.stdout], [0, ''], input);
    }
  } finally { w.clean(); }
});

test('Claude Code: add puts one handler on SessionStart and one on Stop, keeps the person\'s own, and remove gives the bytes back; a checkout\'s own hook is not doubled', () => {
  const w = world();
  try {
    const settings = path.join(w.home, 'settings.json');
    const mine = '{\n  "hooks": {"Stop": [{"hooks":[{"type":"command","command":"echo mine"}]}]}\n}\n';
    fs.writeFileSync(settings, mine);
    const call = (action) => runHook({ host: 'claude-code', kind: 'progress', action, apply: true, settings, env: w.env, home: w.home });
    call('add');
    const { hooks } = JSON.parse(fs.readFileSync(settings, 'utf8'));
    assert.equal(hooks.SessionStart[0].matcher, 'startup|clear');
    assert.deepEqual(hooks.Stop.map((g) => g.hooks[0].command.includes('progress-hook.mjs')), [false, true]);
    assert.equal(call('add').changed, false);
    call('remove');
    assert.equal(fs.readFileSync(settings, 'utf8'), mine);
    fs.writeFileSync(settings, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node /x/work-hook.mjs --agent=claude --brief' }] }] } }));
    assert.match(call('add').notes[0], /already gives the progress brief/);
  } finally { w.clean(); }
});

test('Claude Code: when the tool moved and the person edited the file in between, remove takes out only the hook', () => {
  const w = world();
  try {
    const settings = path.join(w.home, 'settings.json');
    fs.writeFileSync(settings, '{\n  "model": "x"\n}\n');
    const call = (action, nodePath) => runHook({ host: 'claude-code', kind: 'progress', action, apply: true, settings, nodePath, env: w.env, home: w.home });
    call('add', '/old/node');
    const edited = JSON.parse(fs.readFileSync(settings, 'utf8'));
    edited.permissions = { deny: ['Read(secret)'] };
    fs.writeFileSync(settings, `${JSON.stringify(edited, null, 2)}\n`);
    call('add', '/new/node');
    call('remove', '/new/node');
    assert.deepEqual(JSON.parse(fs.readFileSync(settings, 'utf8')), { model: 'x', permissions: { deny: ['Read(secret)'] } });
  } finally { w.clean(); }
});

test('omp: the module hands over the brief once and asks when the session stops, only when the tool is there and never in a subagent', async () => {
  const w = world();
  const saved = { ...process.env };
  try {
    const agentDir = path.join(w.home, 'agent');
    const r = runHook({ host: 'omp', kind: 'progress', action: 'add', apply: true, agentDir, env: w.env, home: w.home });
    const file = path.join(w.home, 'module.mjs');
    fs.copyFileSync(r.file, file);
    const handlers = {};
    let tools = ['mg_progress_add'];
    (await import(pathToFileURL(file).href)).default({ on: (name, fn) => { handlers[name] = fn; }, getActiveTools: () => tools });
    process.env.HOME = w.home;
    delete process.env.MG_PROGRESS_ROOT;
    delete process.env.XDG_CONFIG_HOME;
    w.touch(1);
    const ctx = { cwd: w.work };
    assert.equal(await handlers.before_agent_start({}, { ...ctx, agent: { kind: 'sub' } }), undefined);
    assert.match((await handlers.before_agent_start({}, ctx)).message.content, /shop \(this folder\)/);
    assert.equal(await handlers.before_agent_start({}, ctx), undefined, 'once per process');
    tools = [];
    assert.equal(await handlers.session_stop({}, ctx), undefined, 'the tool is not there');
    tools = ['mcp__mg_memory_mg_progress_add'];
    const stop = await handlers.session_stop({}, ctx);
    assert.equal(stop.continue, true);
    assert.match(stop.additionalContext, /project "shop"/);
  } finally { Object.assign(process.env, saved); w.clean(); }
});

// ---- the push (Phase 4)

/** A bare remote and two clones that both track it. */
function remotes() {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-push-'));
  const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', path.join(dir, 'remote.git')]);
  const clone = (name) => {
    const at = path.join(dir, name);
    execFileSync('git', ['clone', '-q', path.join(dir, 'remote.git'), at], { stdio: 'ignore' });
    for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['core.hooksPath', '/dev/null']]) git(at, 'config', k, v);
    return at;
  };
  const line = (at, host, rel = `progress/shop/${host}.md`) => {
    fs.mkdirSync(path.dirname(path.join(at, rel)), { recursive: true });
    fs.appendFileSync(path.join(at, rel), 'x\n');
    git(at, 'add', '-A');
    git(at, 'commit', '-q', '-m', 'progress');
  };
  const a = clone('a');
  line(a, 'a');
  git(a, 'branch', '-M', 'main');
  git(a, 'push', '-q', '-u', 'origin', 'main');
  const b = clone('b');
  return { dir, a, b, git, line, head: () => git(path.join(dir, 'remote.git'), 'rev-parse', 'main'), clean: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const yes = { isPrivate: () => true };

test('push: refused unless the remote is known to be private, and unless only progress/ would go out', () => {
  const r = remotes();
  try {
    r.line(r.a, 'a');
    const before = r.head();
    assert.match(pushProgress(r.a).reason, /not known to be a private/, 'a remote that is not GitHub cannot be checked');
    r.line(r.a, 'a', 'secret.md');
    assert.match(pushProgress(r.a, { ...yes, force: true }).reason, /other work is waiting .*secret\.md/);
    assert.equal(r.head(), before, 'nothing was sent');
  } finally { r.clean(); }
});

test('push: two computers end with both logs, at most one try a day, and another computer\'s push is never overwritten', () => {
  const r = remotes();
  try {
    r.line(r.a, 'a');
    r.line(r.b, 'b');
    assert.equal(pushProgress(r.a, yes).pushed, true);
    assert.equal(pushProgress(r.b, yes).pushed, true, 'the second one rebases on the first');
    assert.deepEqual(r.git(path.join(r.dir, 'remote.git'), 'ls-tree', '-r', '--name-only', 'main').split('\n'), ['progress/shop/a.md', 'progress/shop/b.md']);
    r.line(r.a, 'a');
    assert.match(pushProgress(r.a, yes).reason, /less than a day ago/);
    fs.appendFileSync(path.join(r.a, 'progress/shop/a.md'), 'open edit\n');
    assert.match(pushProgress(r.a, { ...yes, force: true }).reason, /uncommitted changes/);
    assert.match(fs.readFileSync(path.join(r.a, 'progress/shop/a.md'), 'utf8'), /open edit/);
  } finally { r.clean(); }
});

test('push: every push address must be private, a merge is refused, and what another computer took out of the history is not put back', () => {
  const r = remotes();
  try {
    const origin = path.join(r.dir, 'remote.git');
    const open = path.join(r.dir, 'public.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', open]);
    r.line(r.a, 'a');
    r.git(r.a, 'remote', 'set-url', '--add', '--push', 'origin', origin);
    r.git(r.a, 'remote', 'set-url', '--add', '--push', 'origin', open);
    assert.match(pushProgress(r.a, { isPrivate: (url) => url === origin }).reason, /not known to be a private/);
    assert.equal(r.git(open, 'for-each-ref'), '', 'nothing reached the public one');

    r.git(r.b, 'checkout', '-q', '-b', 'side');
    r.line(r.b, 'b');
    r.git(r.b, 'checkout', '-q', 'main');
    r.git(r.b, 'merge', '-q', '--no-ff', '-m', 'merge', 'side');
    assert.match(pushProgress(r.b, { ...yes, force: true }).reason, /a merge is waiting/);

    r.git(r.b, 'reset', '-q', '--hard', 'origin/main');
    r.line(r.b, 'b', 'secret.env');
    r.git(r.b, 'push', '-q', 'origin', 'main');
    const c = path.join(r.dir, 'c');
    execFileSync('git', ['clone', '-q', origin, c], { stdio: 'ignore' });
    r.git(c, 'reset', '-q', '--hard', 'HEAD~1');
    r.git(c, 'push', '-q', '--force', 'origin', 'main');
    r.line(r.b, 'b');
    assert.match(pushProgress(r.b, { ...yes, force: true }).reason, /other work is waiting .*secret\.env/);
    assert.ok(!r.git(origin, 'ls-tree', '-r', '--name-only', 'main').includes('secret.env'));
  } finally { r.clean(); }
});

test('push: only github.com itself, or an ssh alias of it, is asked whether a repository is private', () => {
  assert.equal(githubRepo('git@github.com:me/notes.git'), 'me/notes');
  assert.equal(githubRepo('git@github.com-personal:me/notes.git'), 'me/notes');
  assert.equal(githubRepo('https://github.com/me/notes'), 'me/notes');
  for (const bad of ['git@github.com.evil.example:me/notes.git', 'https://github.com.evil.example/me/notes', 'https://gitlab.com/me/notes', '/srv/notes.git']) assert.equal(githubRepo(bad), null, bad);
});
