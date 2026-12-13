// plan-exempt — plans/261210-progress-writers/plan.md (Phase 2, thresholds T260 b, T260 e and T262 with real git). living-docs-exempt — test of one progress file per machine, with two real git clones and the CLI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MG_ROOT } from '../_root.mjs';
import { addProgress, syncProgress, watchProject } from '../../scripts/memory-core/progress.mjs';

const MG = path.join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');

function world() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-twomachines-')));
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.config', 'memorygrid'), { recursive: true });
  const git = (cwd, ...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: '1' } });
  const must = (r, what) => { assert.equal(r.status, 0, `${what}: ${r.stderr}${r.stdout}`); return r; };
  const origin = path.join(root, 'origin.git');
  must(git(root, 'init', '-q', '--bare', '-b', 'main', origin), 'init bare');
  const clone = (name) => { const dir = path.join(root, name); must(git(root, 'clone', '-q', origin, dir), `clone ${name}`); return dir; };
  const mg = (dir, args) => spawnSync(process.execPath, [MG, 'progress', ...args, '--root', dir], { env: { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') }, encoding: 'utf8' });
  const save = (dir, message) => { must(git(dir, 'add', '-A'), 'add'); must(git(dir, 'commit', '-q', '-m', message), `commit ${message}`); };
  return { root, home, git, must, origin, clone, mg, save, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('T260 b: two machines that each add a line for the same project merge with no conflict and no merge rule, and both lines are read; the old single file conflicts on the same steps', () => {
  const w = world();
  try {
    const a = w.clone('a');
    addProgress(a, { project: 'game', status: 'in-progress', text: 'start', host: 'a', now: new Date('2026-12-09T09:00:00') });
    w.save(a, 'seed');
    w.must(w.git(a, 'push', '-q', 'origin', 'main'), 'push seed');
    const b = w.clone('b');
    addProgress(a, { project: 'game', status: 'blocked', text: 'A waits for the vendor key', host: 'a', now: new Date('2026-12-09T10:00:00') });
    w.save(a, 'a line');
    w.must(w.git(a, 'push', '-q', 'origin', 'main'), 'push a');
    addProgress(b, { project: 'game', status: 'done', text: 'B shipped the build', host: 'b', now: new Date('2026-12-09T10:05:00') });
    w.save(b, 'b line');
    const pulled = w.git(b, 'pull', '--no-rebase', '--no-edit', 'origin', 'main');
    assert.equal(pulled.status, 0, `${pulled.stderr}${pulled.stdout}`);
    assert.doesNotMatch(`${pulled.stderr}${pulled.stdout}`, /CONFLICT/);
    assert.equal(w.git(b, 'status', '--porcelain').stdout, '');
    const shown = JSON.parse(w.must(w.mg(b, ['show', 'game', '--json']), 'show').stdout);
    assert.equal(shown.entries, 3, 'start, the line of a and the line of b');
    assert.equal(shown.last.text, 'B shipped the build');
    assert.deepEqual(w.git(b, 'ls-files', 'progress').stdout.trim().split('\n').sort(), ['progress/game/a.md', 'progress/game/b.md']);

    // The same steps on the old layout, one file both machines append to: git cannot merge it.
    const c = w.clone('c');
    const old = (dir, text) => fs.appendFileSync(path.join(dir, 'progress', 'game.md'), `- 2026-12-09 ${text}\n`);
    fs.mkdirSync(path.join(c, 'progress'), { recursive: true });
    fs.writeFileSync(path.join(c, 'progress', 'game.md'), '---\ntype: progress\nproject: game\n---\n# game: progress\n\n- 2026-12-09 09:00 | in-progress | start\n');
    w.save(c, 'old seed');
    w.must(w.git(c, 'push', '-q', 'origin', 'main'), 'push old seed');
    const d = w.clone('d');
    old(c, '10:00 | blocked | C waits');
    w.save(c, 'c old line');
    w.must(w.git(c, 'push', '-q', 'origin', 'main'), 'push c');
    old(d, '10:05 | done | D shipped');
    w.save(d, 'd old line');
    const clash = w.git(d, 'pull', '--no-rebase', '--no-edit', 'origin', 'main');
    assert.match(`${clash.stderr}${clash.stdout}`, /CONFLICT/, 'the old layout does conflict on the same steps');
  } finally { w.done(); }
});

test('T262 git: two machines that watch the same project at different folders merge with no conflict, and each keeps its own folder', () => {
  const w = world();
  try {
    const folderA = path.join(w.root, 'folder-a');
    const folderB = path.join(w.root, 'folder-b');
    fs.mkdirSync(folderA);
    fs.mkdirSync(folderB);
    const a = w.clone('a');
    addProgress(a, { project: 'game', status: 'note', text: 'start', host: 'a' });
    w.save(a, 'seed');
    w.must(w.git(a, 'push', '-q', 'origin', 'main'), 'push seed');
    const b = w.clone('b');
    watchProject(a, 'game', folderA, { host: 'a' });
    w.save(a, 'a watches');
    w.must(w.git(a, 'push', '-q', 'origin', 'main'), 'push a');
    watchProject(b, 'game', folderB, { host: 'b' });
    w.save(b, 'b watches');
    const pulled = w.git(b, 'pull', '--no-rebase', '--no-edit', 'origin', 'main');
    assert.equal(pulled.status, 0, `${pulled.stderr}${pulled.stdout}`);
    assert.doesNotMatch(`${pulled.stderr}${pulled.stdout}`, /CONFLICT/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(b, 'progress', '.watch', 'a.json'), 'utf8')).game, folderA);
    assert.equal(JSON.parse(fs.readFileSync(path.join(b, 'progress', '.watch', 'b.json'), 'utf8')).game, folderB);
  } finally { w.done(); }
});

test('T260 e git: sync commits the files of every machine under progress/, and only progress/', () => {
  const w = world();
  try {
    const vault = path.join(w.root, 'vault');
    w.must(w.git(w.root, 'init', '-q', '-b', 'main', vault), 'init vault');
    fs.writeFileSync(path.join(vault, 'other.md'), 'not progress\n');
    addProgress(vault, { project: 'game', status: 'note', text: 'from a', host: 'a' });
    addProgress(vault, { project: 'game', status: 'note', text: 'from b', host: 'b' });
    const env = { ...process.env, HOME: w.home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(w.root, 'gitconfig') };
    fs.writeFileSync(path.join(w.root, 'gitconfig'), '[user]\n\tname = t\n\temail = t@example.com\n[commit]\n\tgpgsign = false\n[core]\n\thooksPath = /dev/null\n');
    const run = (cmd, args, options) => { const r = spawnSync(cmd, args, { ...options, env }); if (r.status !== 0) { const e = new Error(r.stderr?.toString() || 'git failed'); e.stderr = r.stderr; throw e; } return r.stdout.toString(); };
    const result = syncProgress(vault, { force: true, run });
    assert.equal(result.committed, true);
    assert.equal(result.files, 2, 'two files, not one new folder');
    assert.equal(w.git(vault, 'log', '-1', '--format=%s').stdout.trim(), 'progress: 2 files updated');
    assert.deepEqual(w.git(vault, 'ls-files').stdout.trim().split('\n').sort(), ['progress/game/a.md', 'progress/game/b.md']);
    assert.match(w.git(vault, 'status', '--porcelain').stdout, /\?\? other\.md/, 'a file outside progress/ was not committed');
  } finally { w.done(); }
});
