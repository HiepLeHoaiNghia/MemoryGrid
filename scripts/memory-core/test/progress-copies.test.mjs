// plan-exempt — plans/261210-progress-writers/plan.md (Phase 1, thresholds T250 a to g). living-docs-exempt — test of how scripts/memory-core/progress.mjs reads the copies a sync service makes of a progress file.
// The names below are the ones the services document: Dropbox "<name> (<user>'s conflicted copy <date>)", iCloud Drive "<name> 2", Syncthing "<name>.sync-conflict-<date>-<time>-<device>".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addProgress, showProject, listProjects, briefText } from '../progress.mjs';
import { countFsCalls } from './fixtures/count-fs-calls.mjs';

const NOW = new Date('2026-12-10T12:00:00');
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-copies-')));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
const line = (time, status, text) => `- 2026-12-09 ${time} | ${status} | ${text}`;
const HEADER = '---\ntype: progress\nproject: game\n---\n# game: progress\n\n';
function put(root, rel, ...lines) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, `${HEADER}${lines.join('\n')}\n`);
  return abs;
}

const START = line('09:00', 'in-progress', 'start');
const DROPBOX = "progress/game (Alice's conflicted copy 2026-12-09).md";
const ICLOUD = 'progress/game 2.md';
const SYNCTHING = 'progress/game.sync-conflict-20261209-113000-ABC1234.md';

function threeCopies() {
  const root = tmp();
  put(root, 'progress/game.md', START);
  put(root, DROPBOX, START, line('10:00', 'blocked', 'dropbox line'));
  put(root, ICLOUD, START, line('11:00', 'blocked', 'icloud line'));
  put(root, SYNCTHING, START, line('11:30', 'done', 'syncthing line'));
  return root;
}

test('T250 a: the lines of three differently named copies are read, and the latest line wins', () => {
  const root = threeCopies();
  try {
    const shown = showProject(root, 'game', { now: NOW });
    assert.equal(shown.last.text, 'syncthing line');
    assert.equal(shown.last.status, 'done');
    assert.equal(shown.entries, 4, 'the shared first line counts once');
    const rows = listProjects(root, { now: NOW });
    assert.deepEqual(rows.map((r) => r.project), ['game'], 'a copy is not a project of its own');
    assert.equal(rows[0].last.text, 'syncthing line');
    assert.ok(briefText(root, { now: NOW }).includes('syncthing line'));
  } finally { rm(root); }
});

test('T250 b: a line that is the same in the main file and in a copy counts once', () => {
  const root = tmp();
  try {
    put(root, 'progress/game.md', START, line('10:00', 'blocked', 'waiting'));
    put(root, DROPBOX, START, line('10:00', 'blocked', 'waiting'));
    assert.equal(showProject(root, 'game', { now: NOW }).entries, 2);
  } finally { rm(root); }
});

test('T250 c: the copies are named in `conflicts` and in the brief; with no copy nothing is added', () => {
  const root = threeCopies();
  const clean = tmp();
  try {
    const expected = [DROPBOX, ICLOUD, SYNCTHING].sort();
    assert.deepEqual([...showProject(root, 'game', { now: NOW }).conflicts].sort(), expected);
    assert.deepEqual([...listProjects(root, { now: NOW })[0].conflicts].sort(), expected);
    const brief = briefText(root, { now: NOW });
    for (const name of ['conflicted copy', 'game 2.md', 'sync-conflict']) assert.ok(brief.includes(name), `the brief names ${name}`);
    put(clean, 'progress/game.md', START);
    assert.equal('conflicts' in showProject(clean, 'game', { now: NOW }), false, 'no new key without a copy');
    assert.equal('conflicts' in listProjects(clean, { now: NOW })[0], false);
    assert.ok(!briefText(clean, { now: NOW }).toLowerCase().includes('conflict'));
  } finally { rm(root); rm(clean); }
});

test('T250 d: names that are not copies stay what they are; a copy with no main file still shows; a bad line in a copy is dropped', () => {
  const root = tmp();
  try {
    put(root, 'progress/game.md', START);
    put(root, 'progress/game-2.md', line('10:00', 'note', 'a real project called game-2'));
    put(root, 'progress/my-game.md', line('10:00', 'note', 'a real project called my-game'));
    fs.writeFileSync(path.join(root, 'progress', 'notes.txt'), `${line('12:00', 'done', 'not a progress file')}\n`);
    fs.writeFileSync(path.join(root, 'progress', '.watch.json'), '{}\n');
    put(root, 'progress/game 2/inner.md', line('12:00', 'done', 'a folder with a space is not a project'));
    assert.deepEqual(listProjects(root, { now: NOW }).map((r) => r.project).sort(), ['game', 'game-2', 'my-game']);
    const game = showProject(root, 'game', { now: NOW });
    assert.equal(game.entries, 1);
    assert.equal('conflicts' in game, false);

    put(root, 'progress/ghost (conflicted copy).md', 'this line is not a progress line', line('10:30', 'blocked', 'only in the copy'), '- 2026-12-09 99:99 | done | not a time');
    const ghost = showProject(root, 'ghost', { now: NOW });
    assert.equal(ghost.entries, 1, 'only the well formed line is read');
    assert.equal(ghost.last.text, 'only in the copy');
    assert.deepEqual(ghost.conflicts, ['progress/ghost (conflicted copy).md']);
  } finally { rm(root); }
});

test('T250 e: adding a line never changes a copy', () => {
  const root = threeCopies();
  try {
    const copies = [DROPBOX, ICLOUD, SYNCTHING].map((rel) => path.join(root, rel));
    for (const f of copies) fs.utimesSync(f, new Date('2026-12-01T00:00:00'), new Date('2026-12-01T00:00:00'));
    const before = copies.map((f) => ({ text: fs.readFileSync(f, 'utf8'), mtime: fs.statSync(f).mtimeMs }));
    const added = addProgress(root, { project: 'game', status: 'note', text: 'written by this machine', now: new Date('2026-12-10T08:00:00') });
    assert.ok(!copies.some((f) => f.endsWith(added.path)), 'the new line did not go into a copy');
    const after = copies.map((f) => ({ text: fs.readFileSync(f, 'utf8'), mtime: fs.statSync(f).mtimeMs }));
    assert.deepEqual(after, before);
    assert.equal(showProject(root, 'game', { now: NOW }).entries, 5, 'and it is read with the rest');
  } finally { rm(root); }
});

// plan-exempt — plans/261211-t250f-count-not-time/plan.md (Phase 1, T250 f): this test used to compare two timings (4 to 20 ms) and failed on the CI runner three times with correct code
// (0.27.0: 13.66 ms against 4.34 ms, then 21.16 against 5.61; and the first run on the release commits of 0.29.0 and 0.30.0, Node 22). It now counts the file system calls, which load cannot change.
test('T250 f: reading 50 projects with 5 copies makes at most twice as many file system calls as reading the same 50 without copies', () => {
  const plain = tmp();
  const withCopies = tmp();
  try {
    for (let i = 0; i < 50; i += 1) {
      const name = `p${String(i).padStart(2, '0')}x`;
      put(plain, `progress/${name}.md`, START);
      put(withCopies, `progress/${name}.md`, START);
    }
    for (let i = 0; i < 5; i += 1) put(withCopies, `progress/p${String(i).padStart(2, '0')}x 2.md`, START, line('11:00', 'done', 'later'));
    for (const root of [plain, withCopies]) assert.equal(listProjects(root, { now: NOW }).length, 50); // both answer, and every module is loaded before counting
    const base = countFsCalls(() => listProjects(plain, { now: NOW }));
    const slow = countFsCalls(() => listProjects(withCopies, { now: NOW }));
    assert.ok(base >= 50, `the counter saw ${base} calls for 50 projects: it is not counting`);
    assert.ok(slow <= base * 2, `with copies ${slow} file system calls, without ${base}`);
  } finally { rm(plain); rm(withCopies); }
});

test('T250 g: copies inside a project folder are read, de-duplicated and named too, and a valid host name is an ordinary file', () => {
  const root = tmp();
  try {
    put(root, 'progress/game/macbook-pro.md', START);
    put(root, "progress/game/macbook-pro (Alice's conflicted copy 2026-12-09).md", START, line('10:00', 'blocked', 'copy one'));
    put(root, 'progress/game/macbook-pro 2.md', START, line('11:00', 'blocked', 'copy two'));
    put(root, 'progress/game/macbook-pro.sync-conflict-20261209-113000-ABC1234.md', START, line('11:30', 'done', 'copy three'));
    put(root, 'progress/game/macbook-pro-2.md', line('09:30', 'note', 'a second laptop whose name ends in -2'));
    const shown = showProject(root, 'game', { now: NOW });
    assert.equal(shown.last.text, 'copy three');
    assert.equal(shown.entries, 5, 'start, three copies, and the -2 host');
    assert.equal(shown.conflicts.length, 3, 'macbook-pro-2.md is a host file, not a copy');
    assert.ok(!shown.conflicts.some((c) => c.includes('macbook-pro-2')));
  } finally { rm(root); }
});
