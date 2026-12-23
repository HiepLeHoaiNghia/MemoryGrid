// plan-exempt — plans/261208-progress-log/plan.md (Phase 1, thresholds T162 and T163). living-docs-exempt — test of `mg progress` and of the progress brief in the SessionStart hook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MG_ROOT } from '../_root.mjs';
import { addProgress, syncProgress } from '../../scripts/memory-core/progress.mjs';
process.env.MG_PROGRESS_HOST = 'testhost'; // plan-exempt — plans/261210-progress-writers/plan.md (Phase 2, T260): a fixed machine name for the lines this file writes in this process, so the file names are fixed

const MG = path.join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');
// (the SessionStart hook test is in progress-hook.test.mjs: the hook is not part of the engine)

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-progresscli-')));
  const home = path.join(root, 'home');
  const work = path.join(root, 'work');
  fs.mkdirSync(path.join(home, '.config', 'memorygrid'), { recursive: true });
  fs.mkdirSync(work);
  const env = (extra = {}) => ({ PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), MG_PROGRESS_HOST: 'testhost', ...extra }); // plan-exempt — plans/261210-progress-writers/plan.md (Phase 2, T260): a fixed machine name, so the file names are fixed
  const run = (args, extra) => spawnSync(process.execPath, [MG, 'progress', ...args], { env: env(extra), cwd: work, encoding: 'utf8' });
  const json = (args, extra) => { const r = run([...args, '--json'], extra); assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`); return JSON.parse(r.stdout); };
  const vaults = (yaml) => fs.writeFileSync(path.join(home, '.config', 'memorygrid', 'vaults.yaml'), yaml);
  return { root, home, work, env, run, json, vaults };
}
const done = (f) => fs.rmSync(f.root, { recursive: true, force: true });
const sh = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: '/tmp/none', GIT_CONFIG_NOSYSTEM: '1' } });
function gitRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@example.com'], ['config', 'user.name', 't'], ['config', 'commit.gpgsign', 'false']]) assert.equal(sh(dir, ...a).status, 0);
  fs.writeFileSync(path.join(dir, 'other.txt'), 'one\n');
  fs.writeFileSync(path.join(dir, 'staged.txt'), 'one\n');
  assert.equal(sh(dir, 'add', '.').status, 0);
  assert.equal(sh(dir, 'commit', '-q', '-m', 'first').status, 0);
}

test('T162 a: add, show, list, import and brief work through mg, with no git and no worktree', () => {
  const f = fixture();
  try {
    const extra = { MG_PROGRESS_ROOT: path.join(f.root, 'vault') };
    fs.mkdirSync(extra.MG_PROGRESS_ROOT);
    const added = f.json(['add', 'tripplanner', 'in-progress', 'built level 3', '--metric', 'fps=58', '--metric', 'levels=3'], extra);
    assert.match(added.line, /\| in-progress \| built level 3 \| fps=58 levels=3$/);
    assert.equal(fs.existsSync(path.join(extra.MG_PROGRESS_ROOT, '.git')), false);
    const shown = f.json(['show', 'tripplanner'], extra);
    assert.equal(shown.last.text, 'built level 3');
    assert.equal(shown.stale, false);
    assert.equal(f.json(['list'], extra).projects.length, 1);
    const plan = path.join(f.root, 'plan.md'); // a plan written here, so `import` is tested on every checkout (it used to read a plan of the private repository when it existed)
    fs.writeFileSync(plan, '# Plan\n\n## Changelog\n\n| Date | Phase | Note |\n| --- | --- | --- |\n| 2026-12-01 | Phase 1 | first step |\n| 2026-12-02 | Phase 2 | second step |\n');
    assert.equal(f.json(['import', plan, '--project', 'tripplanner'], extra).added, 2);
    assert.match(f.run(['brief'], extra).stdout, /^Progress log .*\n- tripplanner: in-progress/m);
    assert.equal(f.run(['brief'], { MG_PROGRESS_ROOT: path.join(f.root, 'empty') }).stdout, '', 'nothing recorded: nothing printed');
    for (const bad of [['add', 'Bad Name', 'note', 'x'], ['add', 'p', 'finished', 'x'], ['add', 'p', 'note'], ['add', 'p', 'note', 'x', 'extra'], ['show'], ['list', '--stale-days', '0'], ['nope']]) {
      assert.notEqual(f.run(bad, extra).status, 0, bad.join(' '));
    }
    assert.equal(fs.readdirSync(path.join(extra.MG_PROGRESS_ROOT, 'progress')).length, 1, 'the refused calls made no file');
  } finally { done(f); }
});

test('T162 b: a line is written to the first read-write vault and read from every vault, whichever one holds it; --vault picks one; an unknown vault is refused', () => {
  const f = fixture();
  try {
    const real = path.join(f.root, 'real');
    const sample = path.join(f.root, 'sample');
    fs.mkdirSync(real);
    fs.mkdirSync(sample);
    f.vaults(`vaults:\n  - name: real\n    path: ${JSON.stringify(real)}\n    mode: read\n  - name: sample\n    path: ${JSON.stringify(sample)}\n    mode: read-write\n`);
    addProgress(real, { project: 'in-real', status: 'done', text: 'lives in the read vault' });
    const added = f.json(['add', 'in-sample', 'planned', 'goes to the writable vault']);
    assert.equal(added.root, sample);
    assert.ok(fs.existsSync(path.join(sample, 'progress', 'in-sample', 'testhost.md')));
    assert.equal(fs.existsSync(path.join(real, 'progress', 'in-sample')), false, 'a read vault is never written into');
    const all = f.json(['list']).projects.map((p) => `${p.project}@${p.vault}`).sort();
    assert.deepEqual(all, ['in-real@real', 'in-sample@sample']);
    assert.deepEqual(f.json(['list', '--vault', 'real']).projects.map((p) => p.project), ['in-real']);
    assert.equal(f.json(['show', 'in-real']).vault, 'real');
    const unknown = f.run(['list', '--vault', 'nope']);
    assert.notEqual(unknown.status, 0);
    assert.match(unknown.stderr, /no vault named "nope".*real, sample/);
  } finally { done(f); }
});

test('T163 a, b, d: sync commits only progress/, leaves another edited file and another staged file as they were, never pushes, and waits an hour between commits', () => {
  const f = fixture();
  try {
    const repo = path.join(f.root, 'repo');
    const remote = path.join(f.root, 'remote.git');
    gitRepo(repo);
    assert.equal(sh(f.root, 'init', '-q', '--bare', remote).status, 0);
    assert.equal(sh(repo, 'remote', 'add', 'origin', remote).status, 0);
    fs.writeFileSync(path.join(repo, 'other.txt'), 'edited, not staged\n');
    fs.writeFileSync(path.join(repo, 'staged.txt'), 'edited and staged\n');
    assert.equal(sh(repo, 'add', 'staged.txt').status, 0);
    addProgress(repo, { project: 'game', status: 'note', text: 'first line' });
    const first = f.json(['sync'], { MG_PROGRESS_ROOT: repo });
    assert.equal(first.committed, true);
    assert.deepEqual(sh(repo, 'show', '--name-only', '--format=%s', 'HEAD').stdout.split('\n').filter(Boolean), ['progress: 1 file updated', 'progress/game/testhost.md']);
    assert.equal(sh(repo, 'status', '--porcelain').stdout.split('\n').filter(Boolean).sort().join('|'), ' M other.txt|M  staged.txt', 'the other files are as they were');
    assert.equal(sh(repo, 'ls-remote', 'origin').stdout.trim(), '', 'nothing was pushed');

    addProgress(repo, { project: 'game', status: 'note', text: 'second line' });
    const soon = f.json(['sync'], { MG_PROGRESS_ROOT: repo });
    assert.equal(soon.committed, false);
    assert.match(soon.reason, /less than an hour/);
    const count = () => Number(sh(repo, 'rev-list', '--count', 'HEAD').stdout.trim());
    const before = count();
    assert.equal(syncProgress(repo, { now: new Date(Date.now() + 30 * 60 * 1000) }).committed, false, '30 minutes later: still waiting');
    assert.equal(syncProgress(repo, { now: new Date(Date.now() + 61 * 60 * 1000) }).committed, true, '61 minutes later: commits');
    assert.equal(count(), before + 1);
    addProgress(repo, { project: 'game', status: 'note', text: 'third line' });
    assert.equal(f.json(['sync', '--force'], { MG_PROGRESS_ROOT: repo }).committed, true, '--force skips the wait');
    assert.equal(f.json(['sync'], { MG_PROGRESS_ROOT: repo }).reason, 'no change in progress/');
  } finally { done(f); }
});

test('T163 c, e: a folder that is not git, or has no progress/ yet, commits nothing and exits 0; a vault with progress_commit: hourly commits after add, once an hour; a bad value is refused', () => {
  const f = fixture();
  try {
    const plain = path.join(f.root, 'plain');
    fs.mkdirSync(plain);
    addProgress(plain, { project: 'game', status: 'note', text: 'no git here' });
    const r = f.run(['sync'], { MG_PROGRESS_ROOT: plain });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /not a git folder/);
    const repo = path.join(f.root, 'repo');
    gitRepo(repo);
    assert.equal(f.json(['sync'], { MG_PROGRESS_ROOT: repo }).reason, 'no progress/ folder yet');
    f.vaults(`vaults:\n  - name: main\n    path: ${JSON.stringify(repo)}\n    mode: read-write\n    progress_commit: hourly\n`);
    const one = f.json(['add', 'game', 'in-progress', 'first']);
    assert.equal(one.sync.committed, true);
    const two = f.json(['add', 'game', 'in-progress', 'second']);
    assert.equal(two.sync.committed, false, 'the second add within the hour does not commit');
    assert.equal(sh(repo, 'log', '--format=%s').stdout.trim().split('\n').filter((s) => s.startsWith('progress:')).length, 1);
    f.vaults(`vaults:\n  - name: main\n    path: ${JSON.stringify(repo)}\n    mode: read-write\n    progress_commit: sometimes\n`);
    const bad = f.run(['add', 'game', 'note', 'x']);
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /progress_commit must be hourly or off/);
    f.vaults(`vaults:\n  - name: main\n    path: ${JSON.stringify(repo)}\n    mode: read-write\n`);
    assert.equal(f.json(['add', 'game', 'note', 'no auto commit']).sync, undefined, 'off by default: add never commits');
  } finally { done(f); }
});

// plan-exempt — plans/261209-progress-auto/plan.md (Phase 1, T173): the folder a project works in, watched from the command line, with no git anywhere
test('T173: watch names a folder; list, show and brief then say that files changed with no new line, with a line written they stop saying it, and no git is needed', () => {
  const f = fixture();
  try {
    const extra = { MG_PROGRESS_ROOT: path.join(f.root, 'vault') };
    const dir = path.join(f.root, 'kich-ban');
    fs.mkdirSync(extra.MG_PROGRESS_ROOT);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'act1.txt'), 'x\n');
    fs.writeFileSync(path.join(dir, 'act2.txt'), 'x\n');
    f.run(['add', 'phim', 'note', 'started'], extra);
    for (const n of ['act1.txt', 'act2.txt']) fs.utimesSync(path.join(dir, n), new Date(), new Date(Date.now() + 90_000)); // past the minute of the line, which counts as recorded
    assert.equal(fs.existsSync(path.join(dir, '.git')), false, 'a folder with no git');
    assert.match(f.run(['watch', 'phim', dir], extra).stdout, /watching .*kich-ban for phim/);
    const listed = f.json(['list'], extra).projects[0];
    assert.equal(listed.activity.changed, 2);
    assert.equal(listed.unlogged, true);
    assert.match(f.run(['brief'], extra).stdout, /- phim: note .*\| 2 files changed since the last line \(newest .*\): record what they mean with mg_progress_add/);
    assert.match(f.run(['show', 'phim'], extra).stdout, /2 files changed since the last line/);
    for (const bad of [['watch', 'phim'], ['watch', 'Bad Name', dir], ['watch', 'phim', path.join(f.root, 'nope')], ['watch', 'phim', 'relative'], ['watch', 'phim', '--remove', 'extra']]) assert.notEqual(f.run(bad, extra).status, 0, bad.join(' '));
    const quiet = new Date(Date.now() + 3600 * 1000);
    for (const n of ['act1.txt', 'act2.txt']) fs.utimesSync(path.join(dir, n), quiet, new Date(Date.now() - 3600 * 1000));
    assert.doesNotMatch(f.run(['brief'], extra).stdout, /changed since/, 'files older than the last line are not news');
    assert.match(f.run(['watch', 'phim', '--remove'], extra).stdout, /not watched any more/);
    assert.equal('activity' in f.json(['list'], extra).projects[0], false);
  } finally { done(f); }
});

// plan-exempt — plans/261209-prepush-light/plan.md (Phase 1, T182): auto-commit by the vault of the folder written to, however the folder was chosen
test('T182: with MG_PROGRESS_ROOT or --root naming a vault that asked for progress_commit: hourly, add commits once an hour (even if the vault is read); a folder no vault names, or a vault that did not ask, never commits', () => {
  const f = fixture();
  try {
    const asked = path.join(f.root, 'asked');
    const viaFlag = path.join(f.root, 'via-flag');
    const quiet = path.join(f.root, 'quiet');
    const nobody = path.join(f.root, 'nobody');
    for (const d of [asked, viaFlag, quiet, nobody]) gitRepo(d);
    f.vaults(`vaults:\n  - name: notes\n    path: ${JSON.stringify(asked)}\n    mode: read\n    progress_commit: hourly\n  - name: flag\n    path: ${JSON.stringify(viaFlag)}\n    mode: read-write\n    progress_commit: hourly\n  - name: quiet\n    path: ${JSON.stringify(quiet)}\n    mode: read-write\n`);
    const commits = (d) => sh(d, 'log', '--format=%s').stdout.split('\n').filter((s) => s.startsWith('progress:')).length;
    const one = f.json(['add', 'game', 'note', 'first'], { MG_PROGRESS_ROOT: asked });
    assert.equal(one.sync.committed, true, 'the variable names a vault that asked: it commits, although that vault is read');
    assert.equal(f.json(['add', 'game', 'note', 'second'], { MG_PROGRESS_ROOT: asked }).sync.committed, false, 'the second line inside the hour does not');
    assert.equal(commits(asked), 1);
    assert.equal(f.json(['add', 'game', 'note', 'first', '--root', viaFlag]).sync.committed, true, '--root does the same');
    assert.equal(f.json(['add', 'game', 'note', 'first'], { MG_PROGRESS_ROOT: quiet }).sync, undefined, 'a vault that did not ask never commits');
    assert.equal(f.json(['add', 'game', 'note', 'first'], { MG_PROGRESS_ROOT: nobody }).sync, undefined, 'a folder no vault names never commits, git or not');
    assert.equal(commits(quiet) + commits(nobody), 0);
    assert.equal(sh(asked, 'status', '--porcelain').stdout.trim(), 'M progress/game/testhost.md', 'the second line waits for the next hour: it is the only thing not committed, and nothing outside progress/ was touched');
  } finally { done(f); }
});

// plan-exempt — plans/261209-progress-route/plan.md (Phase 1, T192): the project from the working folder, `where`, and the guard on a name that looks like another; no git anywhere
test('T192: add with two arguments takes the project from the working folder, refuses outside a watched folder and lists the watched ones; three arguments work as before; where says which project a folder is in', () => {
  const f = fixture();
  try {
    const vault = path.join(f.root, 'vault');
    const game = path.join(f.root, 'game');
    const src = path.join(game, 'src');
    fs.mkdirSync(vault);
    fs.mkdirSync(src, { recursive: true });
    const extra = { MG_PROGRESS_ROOT: vault };
    const runIn = (cwd, args) => spawnSync(process.execPath, [MG, 'progress', ...args], { env: f.env(extra), cwd, encoding: 'utf8' });
    assert.equal(runIn(f.work, ['watch', 'game', game]).status, 0);
    assert.equal(fs.existsSync(path.join(game, '.git')), false, 'a folder with no git');

    const two = runIn(src, ['add', 'in-progress', 'built level 3', '--json']);
    assert.equal(two.status, 0, two.stderr);
    assert.equal(JSON.parse(two.stdout).path, 'progress/game/testhost.md');
    assert.match(fs.readFileSync(path.join(vault, 'progress', 'game', 'testhost.md'), 'utf8'), /\| in-progress \| built level 3\n$/);

    const outside = runIn(f.work, ['add', 'in-progress', 'nowhere']);
    assert.notEqual(outside.status, 0);
    assert.match(outside.stderr, /not inside a watched folder/);
    assert.match(outside.stderr, /game = /, 'the watched projects are listed');
    assert.deepEqual(fs.readdirSync(path.join(vault, 'progress'), { recursive: true }).map(String).filter((n) => n.endsWith('.md')).sort(), ['game/testhost.md'], 'the refused call wrote no file');

    const three = runIn(f.work, ['add', 'game', 'note', 'from anywhere', '--json']);
    assert.equal(three.status, 0, three.stderr);
    const notAStatus = runIn(src, ['add', 'game', 'a text without a status']);
    assert.notEqual(notAStatus.status, 0);
    assert.match(notAStatus.stderr, /is not a status/);

    assert.match(runIn(path.join(src), ['where']).stdout, /belongs to game/);
    const lost = JSON.parse(runIn(f.work, ['where', '--json']).stdout);
    assert.equal(lost.project, null);
    assert.deepEqual(lost.watched.map((w) => w.project), ['game']);
    assert.equal(runIn(f.work, ['where']).status, 0, 'where outside a watched folder is an answer, not an error');
    assert.equal(JSON.parse(runIn(f.work, ['where', src, '--json']).stdout).project, 'game', 'where takes a folder');
  } finally { done(f); }
});

test('T192 guard: a new name that looks like an existing project is refused with the name it looks like, and --new lets it through; where --project says the same', () => {
  const f = fixture();
  try {
    const vault = path.join(f.root, 'vault');
    fs.mkdirSync(vault);
    const extra = { MG_PROGRESS_ROOT: vault };
    assert.equal(f.run(['add', 'tripplanner', 'note', 'first'], extra).status, 0);
    const slip = f.run(['add', 'trip-planner', 'note', 'x'], extra);
    assert.notEqual(slip.status, 0);
    assert.match(slip.stderr, /did you mean "tripplanner"/);
    assert.equal(fs.existsSync(path.join(vault, 'progress', 'trip-planner')), false);
    const said = JSON.parse(f.run(['where', '--project', 'trip-planner', '--json'], extra).stdout);
    assert.equal(said.exists, false);
    assert.equal(said.did_you_mean, 'tripplanner');
    const real = JSON.parse(f.run(['where', '--project', 'tripplanner', '--json'], extra).stdout);
    assert.equal(real.exists, true);
    assert.equal(real.did_you_mean, null);
    assert.equal(f.run(['add', 'trip-planner', 'note', 'x', '--new'], extra).status, 0);
    assert.equal(f.run(['add', 'phim', 'note', 'unrelated names are not stopped'], extra).status, 0);
  } finally { done(f); }
});

// plan-exempt — plans/261209-progress-nudge/plan.md (Phase 1, T220): mg progress nudge answers whether the working folder holds changes with no progress line, and the sentence for an agent
test('T220 cli: nudge says yes with project, count and the sentence for a watched folder with a file newer than the last line, and no for a folder outside; it writes nothing', () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.home, '.config', 'memorygrid', 'agent-write'), 'on\n'); // plan-exempt — plans/261210-nudge-switch/plan.md (Phase 1, T290 b): the nudge asks only while "agents may write" is on
    const vault = path.join(f.root, 'vault');
    const game = path.join(f.root, 'game');
    fs.mkdirSync(vault);
    fs.mkdirSync(game);
    const extra = { MG_PROGRESS_ROOT: vault };
    const runIn = (cwd, args) => spawnSync(process.execPath, [MG, 'progress', ...args], { env: f.env(extra), cwd, encoding: 'utf8' });
    assert.equal(runIn(f.work, ['watch', 'game', game]).status, 0);
    fs.writeFileSync(path.join(game, 'a.ts'), 'x');
    const before = fs.readdirSync(path.join(vault, 'progress')).join();

    const yes = JSON.parse(runIn(game, ['nudge', '--json']).stdout);
    assert.equal(yes.nudge, true);
    assert.equal(yes.project, 'game');
    assert.equal(yes.changed, 1);
    assert.match(yes.text, /mg_progress_add.*project "game".*apply: true/);

    const no = JSON.parse(runIn(f.work, ['nudge', '--json']).stdout);
    assert.deepEqual(no, { nudge: false });
    assert.equal(runIn(f.work, ['nudge']).stdout.trim(), 'nothing to record');
    assert.equal(JSON.parse(runIn(f.work, ['nudge', game, '--json']).stdout).project, 'game', 'nudge takes a folder');
    assert.equal(fs.readdirSync(path.join(vault, 'progress')).join(), before, 'nudge wrote no file');
  } finally { done(f); }
});

// plan-exempt — plans/261210-nudge-switch/plan.md (Phase 1, T290 a-d): the nudge asks an agent to call mg_progress_add, and that tool refuses while "agents may write" is off, so the question would cost turns and end in a refusal
test('T290: while "agents may write" is off the nudge says so and asks nobody; the switch is read at every call; with nothing to record there is no reason', () => {
  const f = fixture();
  try {
    const vault = path.join(f.root, 'vault');
    const game = path.join(f.root, 'game');
    const quiet = path.join(f.root, 'quiet');
    for (const d of [vault, game, quiet]) fs.mkdirSync(d);
    const extra = { MG_PROGRESS_ROOT: vault };
    const runIn = (cwd, args) => spawnSync(process.execPath, [MG, 'progress', ...args], { env: f.env(extra), cwd, encoding: 'utf8' });
    const answer = (cwd) => JSON.parse(runIn(cwd, ['nudge', '--json']).stdout);
    const switchFile = path.join(f.home, '.config', 'memorygrid', 'agent-write');
    assert.equal(runIn(f.work, ['watch', 'game', game]).status, 0);
    assert.equal(runIn(f.work, ['watch', 'quiet', quiet]).status, 0);
    fs.writeFileSync(path.join(game, 'a.ts'), 'x');

    // a: off (no file at all) and files changed since the last line
    assert.deepEqual(answer(game), { nudge: false, reason: 'agent-write-off', project: 'game' });
    const said = runIn(game, ['nudge']).stdout;
    assert.match(said, /"game"/);
    assert.match(said, /agents may write/);
    assert.match(said, /mg memory agent-write on/);

    // b and d: switched on, the same folder is asked as before; switched off again, silent again
    fs.writeFileSync(switchFile, 'on\n');
    const on = answer(game);
    assert.equal(on.nudge, true);
    assert.match(on.text, /mg_progress_add.*project "game".*apply: true/);
    assert.equal(on.reason, undefined);
    fs.writeFileSync(switchFile, 'off\n');
    assert.equal(answer(game).nudge, false);
    assert.equal(answer(game).reason, 'agent-write-off');

    // c: off, but nothing would have been asked: no reason, the old words
    assert.deepEqual(answer(quiet), { nudge: false }, 'a watched folder with no file changed');
    assert.deepEqual(answer(f.work), { nudge: false }, 'a folder outside every watched one');
    assert.equal(runIn(f.work, ['nudge']).stdout.trim(), 'nothing to record');
  } finally { done(f); }
});

// plan-exempt — plans/261209-omp-progress-brief/plan.md (Phase 1, T241): brief --folder puts the project of that folder first
test('T241 cli: brief --folder puts the project of that folder first and keeps it inside the cap; a folder outside every watched one, or no --folder, prints the old text', () => {
  const f = fixture();
  try {
    const vault = path.join(f.root, 'vault');
    const game = path.join(f.root, 'game');
    fs.mkdirSync(vault);
    fs.mkdirSync(game);
    for (const name of ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'zulu']) addProgress(vault, { project: name, status: 'in-progress', text: `line of ${name}: ${'x'.repeat(150)}` });
    assert.match(f.run(['watch', 'zulu', game, '--root', vault]).stdout, /watching/);
    const plain = f.run(['brief', '--root', vault]);
    assert.equal(plain.status, 0, plain.stderr);
    assert.ok(!plain.stdout.includes('- zulu'), 'precondition: the cap drops zulu');
    const here = f.run(['brief', '--root', vault, '--folder', game]);
    assert.equal(here.status, 0, here.stderr);
    assert.match(here.stdout.split('\n')[1], /^- zulu \(this folder\): in-progress .*line of zulu/);
    assert.equal(f.run(['brief', '--root', vault, '--folder', f.work]).stdout, plain.stdout, 'a folder outside every watched one changes nothing');
  } finally { done(f); }
});

// plan-exempt — plans/261210-progress-writers/plan.md (Phase 1, T250 c): list, show, brief and the JSON say that copies made by a sync tool were read
test('T250 c cli: list, show and brief name the sync copies they read, the JSON lists them in conflicts, and a vault without copies prints no warning', () => {
  const f = fixture();
  try {
    const vault = path.join(f.root, 'vault');
    const clean = path.join(f.root, 'clean');
    const head = '---\ntype: progress\nproject: game\n---\n# game: progress\n\n';
    const first = '- 2026-12-09 09:00 | in-progress | start';
    fs.mkdirSync(path.join(vault, 'progress'), { recursive: true });
    fs.mkdirSync(path.join(clean, 'progress'), { recursive: true });
    fs.writeFileSync(path.join(vault, 'progress', 'game.md'), `${head}${first}\n`);
    fs.writeFileSync(path.join(vault, 'progress', 'game 2.md'), `${head}${first}\n- 2026-12-09 11:00 | done | written on the other machine\n`);
    fs.writeFileSync(path.join(clean, 'progress', 'game.md'), `${head}${first}\n`);
    for (const args of [['list'], ['show', 'game'], ['brief']]) {
      const r = f.run([...args, '--root', vault]);
      assert.equal(r.status, 0, `${args[0]}: ${r.stderr}`);
      assert.match(r.stdout, /looks like a conflicted copy made by a sync tool \(progress\/game 2\.md\)/, args[0]);
      assert.match(r.stdout, /written on the other machine/, `${args[0]} shows the line that only the copy has`);
      assert.doesNotMatch(f.run([...args, '--root', clean]).stdout, /conflict/i, `${args[0]} with no copy`);
    }
    assert.deepEqual(f.json(['show', 'game', '--root', vault]).conflicts, ['progress/game 2.md']);
    assert.deepEqual(f.json(['list', '--root', vault]).projects[0].conflicts, ['progress/game 2.md']);
  } finally { done(f); }
});

// plan-exempt — plans/261210-default-project/plan.md (Phase 1, T280 a, b, d, e)
test('T280 cli: with nothing watched a line with no project goes to the default project general; with a watched folder somewhere the old refusal stays and hints at general; where says it; general is an ordinary name', () => {
  const f = fixture();
  try {
    const vault = path.join(f.root, 'vault');
    const nowhere = path.join(f.root, 'nowhere');
    const game = path.join(f.root, 'game');
    for (const d of [vault, nowhere, game]) fs.mkdirSync(d);
    const runIn = (args) => spawnSync(process.execPath, [MG, 'progress', ...args], { env: f.env({ MG_PROGRESS_ROOT: vault }), cwd: nowhere, encoding: 'utf8' });
    const mdFiles = () => (fs.existsSync(path.join(vault, 'progress')) ? fs.readdirSync(path.join(vault, 'progress'), { recursive: true }).map(String).filter((n) => n.endsWith('.md')).sort() : []);

    const whereBefore = JSON.parse(runIn(['where', '--json']).stdout);
    assert.equal(whereBefore.project, null);
    assert.equal(whereBefore.default, 'general', 'T280 d: nothing is watched, so lines go to general');
    assert.match(runIn(['where']).stdout, /goes to "general"/);

    const first = runIn(['add', 'note', 'call the roofer', '--json']);
    assert.equal(first.status, 0, first.stderr);
    const out = JSON.parse(first.stdout);
    assert.equal(out.path, 'progress/general/testhost.md');
    assert.equal(out.from, 'default');
    assert.match(fs.readFileSync(path.join(vault, 'progress', 'general', 'testhost.md'), 'utf8'), /\| note \| call the roofer\n$/);
    assert.match(runIn(['add', 'note', 'second thing']).stdout, /default project "general"/, 'the text output says where the line went');

    const slip = runIn(['add', 'gen-eral', 'note', 'a slip']);
    assert.notEqual(slip.status, 0);
    assert.match(slip.stderr, /did you mean "general"/, 'T280 e: general is an ordinary name for the name guard');
    assert.equal(runIn(['add', 'general', 'note', 'named on purpose']).status, 0);

    assert.equal(runIn(['watch', 'game', game]).status, 0);
    const before = mdFiles();
    const refused = runIn(['add', 'note', 'not any more']);
    assert.notEqual(refused.status, 0, 'T280 b: with something watched, outside it, the old refusal stays');
    assert.match(refused.stderr, /not inside a watched folder/);
    assert.match(refused.stderr, /game = /, 'the watched projects are listed');
    assert.match(refused.stderr, /project "general"/, 'and general is offered');
    assert.deepEqual(mdFiles(), before, 'the refused call wrote no file');
    assert.equal('default' in JSON.parse(runIn(['where', '--json']).stdout), false, 'no default key once something is watched');
  } finally { done(f); }
});

// plan-exempt — plans/261210-progress-screen/plan.md (Phase 3, T302 g): the progress screen always writes with an explicit --root, and the guard against a slip in a project name (trip-planner for tripplanner) compared the name only with the projects of that one vault, so a name that looks like a project of another vault went through
test('T302 g: writing to a vault refuses a name that looks like a project of ANOTHER vault of vaults.yaml, --new lets it through, and an unrelated name is not stopped', () => {
  const f = fixture();
  try {
    const a = path.join(f.root, 'vault-a');
    const b = path.join(f.root, 'vault-b');
    fs.mkdirSync(a);
    fs.mkdirSync(b);
    f.vaults(`vaults:\n  - name: notes\n    path: ${a}\n    mode: read\n  - name: second\n    path: ${b}\n    mode: read-write\n`);
    assert.equal(f.run(['add', 'tripplanner', 'note', 'the first project', '--root', a]).status, 0);
    const refused = f.run(['add', 'trip-planner', 'note', 'a slip', '--root', b]);
    assert.notEqual(refused.status, 0, 'a name that looks like a project of the other vault is refused');
    assert.match(refused.stderr, /did you mean "tripplanner"/);
    assert.equal(fs.existsSync(path.join(b, 'progress')), false, 'the refusal wrote nothing in the vault');
    assert.equal(f.run(['add', 'trip-planner', 'note', 'on purpose', '--root', b, '--new']).status, 0, '--new says it is a different project');
    assert.equal(f.run(['add', 'phim', 'note', 'an unrelated name', '--root', b]).status, 0, 'an unrelated name is not stopped');
  } finally { done(f); }
});

test('watch --remove in a vault that does not hold the folder is refused and names the vault that does', () => {
  const f = fixture();
  try {
    const [a, b, work] = ['a', 'b', 'game'].map((n) => path.join(f.root, n));
    for (const d of [a, b, work]) fs.mkdirSync(d);
    f.vaults(`vaults:\n  - name: one\n    path: ${a}\n    mode: read-write\n  - name: two\n    path: ${b}\n    mode: read-write\n`);
    assert.equal(f.run(['watch', 'game', work, '--root', a]).status, 0);
    const wrong = f.run(['watch', 'game', '--remove', '--root', b]);
    assert.notEqual(wrong.status, 0, 'nothing was removed, so it is not a success');
    assert.match(wrong.stderr, /"one"/);
    assert.match(f.run(['watch', 'game', '--remove', '--root', a]).stdout, /not watched any more/);
    assert.match(f.run(['watch', 'game', '--remove', '--root', b]).stdout, /was not watched/, 'watched nowhere: an answer, not an error');
  } finally { done(f); }
});
