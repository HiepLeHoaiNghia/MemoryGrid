// plan-exempt — plans/261210-progress-writers/plan.md (Phase 2, thresholds T260 a, c, e, f, T261 and T262). living-docs-exempt — test of one progress file per machine in scripts/memory-core/progress.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addProgress, showProject, listProjects, briefText, importPlan, knownProjects, hostName, fileOf, readWatch, watchProject, unwatchProject, resolveProject, HOST_RE } from '../progress.mjs';
import { countFsCalls } from './fixtures/count-fs-calls.mjs';

const NOW = new Date('2026-12-10T12:00:00');
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-hosts-')));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
const HEADER = '---\ntype: progress\nproject: game\n---\n# game: progress\n\n';
const put = (root, rel, ...lines) => {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, `${HEADER}${lines.join('\n')}\n`);
  return abs;
};
const line = (time, status, text) => `- 2026-12-09 ${time} | ${status} | ${text}`;
/** Runs `fn` with MG_PROGRESS_HOST set (or removed), and puts the old value back. */
const withHost = (value, fn) => {
  const old = process.env.MG_PROGRESS_HOST;
  if (value === undefined) delete process.env.MG_PROGRESS_HOST;
  else process.env.MG_PROGRESS_HOST = value;
  try { return fn(); } finally { if (old === undefined) delete process.env.MG_PROGRESS_HOST; else process.env.MG_PROGRESS_HOST = old; }
};

test('T260 a: add writes progress/<project>/<host>.md with a header, the host comes from MG_PROGRESS_HOST, and the old single file is left alone', () => {
  const root = tmp();
  try {
    const old = put(root, 'progress/game.md', line('09:00', 'in-progress', 'written before the change'));
    const oldBytes = fs.readFileSync(old, 'utf8');
    const first = withHost('Studio-Mac', () => addProgress(root, { project: 'game', status: 'note', text: 'from the studio', now: new Date('2026-12-10T10:00:00') }));
    assert.equal(first.path, 'progress/game/studio-mac.md');
    assert.equal(first.created, true);
    const file = path.join(root, first.path);
    const afterFirst = fs.readFileSync(file, 'utf8');
    assert.ok(afterFirst.startsWith('---\ntype: progress\nproject: game\nhost: studio-mac\n---\n'), afterFirst);
    const second = withHost('Studio-Mac', () => addProgress(root, { project: 'game', status: 'done', text: 'second line', now: new Date('2026-12-10T11:00:00') }));
    assert.equal(second.created, false);
    assert.ok(fs.readFileSync(file, 'utf8').startsWith(afterFirst), 'the earlier bytes did not change');
    assert.equal(fs.readFileSync(old, 'utf8'), oldBytes, 'the old file was not touched');
    const expectedDefault = os.hostname().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'unknown';
    assert.equal(withHost(undefined, () => hostName()), expectedDefault, 'with no MG_PROGRESS_HOST the machine name is used');
    assert.equal(fileOf('game', 'laptop'), 'progress/game/laptop.md');
  } finally { rm(root); }
});

test('T260 c: a project kept in the old single file is still read everywhere, and a new line goes into the file of this machine and becomes the last line when it is later', () => {
  const root = tmp();
  const folder = tmp();
  try {
    put(root, 'progress/game.md', line('09:00', 'in-progress', 'old file line'));
    fs.writeFileSync(path.join(root, 'progress', '.watch.json'), `${JSON.stringify({ game: folder })}\n`);
    const before = showProject(root, 'game', { now: NOW });
    assert.equal(before.last.text, 'old file line');
    assert.equal(resolveProject(root, folder).project, 'game', 'the old .watch.json still names the folder');
    const added = withHost('laptop', () => addProgress(root, { project: 'game', status: 'blocked', text: 'new line', now: new Date('2026-12-10T10:00:00') }));
    assert.equal(added.path, 'progress/game/laptop.md');
    const after = showProject(root, 'game', { now: NOW });
    assert.equal(after.last.text, 'new line');
    assert.equal(after.entries, 2);
    assert.deepEqual(listProjects(root, { now: NOW }).map((r) => r.project), ['game']);
    assert.ok(briefText(root, { now: NOW }).includes('new line'));
    const plan = path.join(root, 'plan.md');
    fs.writeFileSync(plan, '# Plan\n\n## Changelog\n\n| Date | Phase | Note |\n| --- | --- | --- |\n| 2026-12-01 | Plan created | first |\n');
    const one = withHost('laptop', () => importPlan(root, 'game', plan));
    assert.deepEqual([one.path, one.added], ['progress/game/laptop.md', 1]);
    const again = withHost('laptop', () => importPlan(root, 'game', plan));
    assert.deepEqual([again.added, again.skipped], [0, 1], 'running it again adds nothing');
    const watched = withHost('laptop', () => watchProject(root, 'game', folder));
    assert.equal(watched.file, path.join('progress', '.watch', 'laptop.json'));
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'progress', '.watch.json'), 'utf8')).game, folder, 'the old watch file was not rewritten');
  } finally { rm(root); rm(folder); }
});

test('T260 e: a project kept in both layouts is one project, and the name guard still sees it', () => {
  const root = tmp();
  try {
    put(root, 'progress/tripplanner.md', line('09:00', 'in-progress', 'old file'));
    put(root, 'progress/tripplanner/laptop.md', line('10:00', 'note', 'laptop'));
    put(root, 'progress/tripplanner/mini.md', line('11:00', 'note', 'mini'));
    put(root, 'progress/other/mini.md', line('11:00', 'note', 'a project that only has a machine file'));
    const known = knownProjects(root);
    assert.deepEqual([...known].sort(), ['other', 'tripplanner']);
    assert.equal(listProjects(root, { now: NOW }).filter((r) => r.project === 'tripplanner').length, 1);
    assert.throws(() => addProgress(root, { project: 'trip-planner', status: 'note', text: 'a slip', known }), /did you mean "tripplanner"/);
  } finally { rm(root); }
});

test('T260 f: hostile or odd machine names become safe file names that stay inside progress/<project>/, and files that are not machine files are ignored', () => {
  const root = tmp();
  const outside = tmp();
  try {
    const cases = [['../x', 'x'], ['A B', 'a-b'], ['Mac.local', 'mac-local'], ['Ünal Mac', 'nal-mac'], ['   ', 'unknown'], ['a'.repeat(80), 'a'.repeat(40)], ['-lead', 'lead'], ['UPPER', 'upper'], ['a/../../etc', 'a-etc']];
    for (const [raw, expected] of cases) {
      assert.equal(withHost(raw, () => hostName()), expected, JSON.stringify(raw));
      const added = withHost(raw, () => addProgress(root, { project: 'game', status: 'note', text: `from ${expected}`, now: NOW }));
      assert.equal(path.dirname(path.resolve(root, added.path)), path.join(root, 'progress', 'game'), `${raw} stayed inside the project folder`);
      assert.match(path.basename(added.path, '.md'), HOST_RE);
    }
    const entries = showProject(root, 'game', { now: NOW }).entries;
    fs.writeFileSync(path.join(root, 'progress', 'game', 'Bad Name.md'), `${line('12:30', 'done', 'a file whose name is not a machine name')}\n`);
    fs.writeFileSync(path.join(root, 'progress', 'game', 'notes.txt'), `${line('12:31', 'done', 'not markdown')}\n`);
    fs.mkdirSync(path.join(root, 'progress', 'game', 'sub'));
    fs.writeFileSync(path.join(root, 'progress', 'game', 'sub', 'deep.md'), `${line('12:32', 'done', 'two folders down')}\n`);
    const target = path.join(outside, 'elsewhere.md');
    fs.writeFileSync(target, `${line('12:33', 'done', 'outside the vault, reached through a link')}\n`);
    fs.symlinkSync(target, path.join(root, 'progress', 'game', 'linked.md'));
    assert.equal(showProject(root, 'game', { now: NOW }).entries, entries, 'none of those files is read');
  } finally { rm(root); rm(outside); }
});

// plan-exempt — plans/261210-progress-writers/plan.md (T261, changed 2026-12-10 with the owner's agreement, and again 2026-12-12 by plans/261212-two-flaky-tests/plan.md): the first form said "a median of at most 100 ms" and failed once on a CI runner that was also building the app.
// The second form compared two timings (5.87 ms against 56.34 ms, limit 8 times) and failed once on the CI runner on the release commit of 0.30.1 with correct code. It now counts the file system calls,
// which load cannot change: 103 against 353 for 50 projects (ratio 3.43), and the same ratio at 100 and 200 projects, so the cost grows with the number of files and no faster.
test('T261: listing 50 projects kept by 3 machines each makes at most 8 times as many file system calls as listing the same 50 projects kept in one file each', () => {
  const single = tmp();
  const hosts = tmp();
  try {
    for (let i = 0; i < 50; i += 1) {
      const name = `p${String(i).padStart(2, '0')}x`;
      put(single, `progress/${name}.md`, line('09:00', 'in-progress', 'first'), line('10:00', 'note', 'again'));
      for (const host of ['laptop', 'mini', 'studio']) put(hosts, `progress/${name}/${host}.md`, line('09:00', 'in-progress', 'first'), line('10:00', 'note', 'again'));
    }
    for (const root of [single, hosts]) assert.equal(listProjects(root, { now: NOW }).length, 50); // check both answer
    const one = countFsCalls(() => listProjects(single, { now: NOW }));
    const many = countFsCalls(() => listProjects(hosts, { now: NOW }));
    assert.ok(many <= one * 8, `one file each ${one} calls, three machines each ${many} calls`);
  } finally { rm(single); rm(hosts); }
});

test('T262: the watched folders are kept per machine, so two machines naming different folders for one project do not overwrite each other', () => {
  const root = tmp();
  const dirA = tmp();
  const dirB = tmp();
  const dirC = tmp();
  try {
    fs.mkdirSync(path.join(root, 'progress'), { recursive: true });
    fs.writeFileSync(path.join(root, 'progress', '.watch.json'), `${JSON.stringify({ shared: dirC })}\n`);
    watchProject(root, 'game', dirA, { host: 'a' });
    watchProject(root, 'game', dirB, { host: 'b' });
    assert.ok(fs.existsSync(path.join(root, 'progress', '.watch', 'a.json')) && fs.existsSync(path.join(root, 'progress', '.watch', 'b.json')));
    assert.deepEqual(readWatch(root, { host: 'a' }).game, [dirA]);
    assert.deepEqual(readWatch(root, { host: 'b' }).game, [dirB]);
    assert.deepEqual(readWatch(root, { host: 'a' }).shared, [dirC], 'the old watch file is still read');
    assert.equal(withHost('b', () => resolveProject(root, dirB)?.project), 'game');
    assert.equal(withHost('b', () => resolveProject(root, dirA)), null, 'this machine does not use the folder another machine named');
    assert.deepEqual(unwatchProject(root, 'game', { host: 'a' }), { project: 'game', removed: true, folders: [] });
    assert.deepEqual(readWatch(root, { host: 'b' }).game, [dirB], 'the other machine kept its folder');
    assert.equal(unwatchProject(root, 'game', { host: 'a' }).removed, false);
    assert.equal(unwatchProject(root, 'shared', { host: 'a' }).removed, true, 'an entry that only the old file holds can be removed too');
  } finally { rm(root); rm(dirA); rm(dirB); rm(dirC); }
});
