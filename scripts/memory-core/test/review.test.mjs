// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18, threshold T26); living-docs-exempt — see the plan
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { actionLines, renew, review, reviewLines, undo, undoDir } from '../review.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const MG = path.join(ROOT, 'scripts', 'mg-cli', 'mg.mjs');
const DAY = 86_400_000;
const NOW = Date.now();
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rev-'));
const put = (base, rel, text, ageDays) => {
  const p = path.join(base, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  if (ageDays !== undefined) { const t = (NOW - ageDays * DAY) / 1000; fs.utimesSync(p, t, t); }
};
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
/** Content hash and modification time of every file, as one string. */
function state(dir) {
  const out = [];
  (function walk(d) { for (const n of fs.readdirSync(d).sort()) { const p = path.join(d, n); const st = fs.lstatSync(p); if (st.isDirectory()) walk(p); else out.push(`${path.relative(dir, p)}:${sha(p)}:${st.mtimeMs}`); } })(dir);
  return out.join('\n');
}

/** 40 notes: 10 old and linked to (ages 200 to 290), 10 old and not linked (ages 300 to 390: older than the linked ones), 20 recent (the first 10 link to the old linked ones). */
function scene() {
  const base = tmp();
  const vault = path.join(base, 'vault');
  const state = path.join(base, 'state');
  for (let i = 0; i < 10; i++) put(vault, `old/linked${i}.md`, `# Linked ${i}\n\nan old note number ${i}\n`, 200 + i * 10);
  for (let i = 0; i < 10; i++) put(vault, `old/alone${i}.md`, `# Alone ${i}\n\nan old note nobody links to ${i}\n`, 300 + i * 10);
  for (let i = 0; i < 20; i++) {
    const link = i < 10 ? (i % 2 ? `see [[linked${i}]]` : `see [it](../old/linked${i}.md)`) : 'no links here';
    put(vault, `new/n${i}.md`, `# New ${i}\n\nrecent note ${i}; ${link}\n`, i);
  }
  return { base, vault, state };
}
const cleanup = (s) => fs.rmSync(s.base, { recursive: true, force: true });

test('the old notes that other notes link to come first, then the others; no recent note is listed', () => {
  const s = scene();
  try {
    const r = review(s.vault, { days: 180, top: 100, now: NOW });
    assert.equal(r.old_notes, 20);
    assert.equal(r.scanned, 40);
    const names = r.notes.map((n) => n.path);
    assert.ok(names.slice(0, 10).every((p) => p.startsWith('old/linked')), names.slice(0, 10).join(', '));
    assert.ok(names.slice(10).every((p) => p.startsWith('old/alone')));
    assert.ok(names.every((p) => p.startsWith('old/')));
    assert.deepEqual(r.notes.slice(0, 10).map((n) => n.linked_from), Array(10).fill(1));
    assert.equal(r.notes[0].path, 'old/linked9.md', 'among the linked ones the oldest first');
    assert.deepEqual(r.notes[0].sources, ['new/n9.md']);
    assert.equal(r.notes[10].linked_from, 0);
    assert.equal(review(s.vault, { days: 180, top: 3, now: NOW }).shown, 3);
    assert.equal(review(s.vault, { days: 1000, now: NOW }).old_notes, 0);
    assert.match(reviewLines(review(s.vault, { top: 2, now: NOW })).join('\n'), /20 of 40 note\(s\) not modified for 180 days or more/);
  } finally { cleanup(s); }
});

test('a note that links to itself, or a link in a code block, is not a reason to look at a note', () => {
  const base = tmp();
  try {
    put(base, 'a.md', '# A\n\nsee [[a]] and `[[b]]`\n\n```\n[[b]]\n```\n', 400);
    put(base, 'b.md', '# B\n\nalone\n', 400);
    const r = review(base, { now: NOW });
    assert.deepEqual(r.notes.map((n) => [n.path, n.linked_from]), [['a.md', 0], ['b.md', 0]]);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('renew changes only the modification date of the named notes, and a preview changes nothing', () => {
  const s = scene();
  try {
    const before = state(s.vault);
    const p = renew(s.vault, ['old/linked0.md', 'old/alone0.md'], { stateDir: s.state, now: NOW });
    assert.equal(p.apply, false);
    assert.equal(p.renewed, 2);
    assert.equal(state(s.vault), before, 'a preview changes neither text nor dates');
    assert.equal(fs.existsSync(s.state), false, 'a preview writes no undo record');
    const textBefore = ['old/linked0.md', 'old/alone0.md'].map((f) => sha(path.join(s.vault, f)));
    const r = renew(s.vault, ['old/linked0.md', 'old/alone0.md'], { apply: true, stateDir: s.state, now: NOW });
    assert.equal(r.apply, true);
    assert.deepEqual(['old/linked0.md', 'old/alone0.md'].map((f) => sha(path.join(s.vault, f))), textBefore, 'not a byte of text changed');
    for (const f of ['old/linked0.md', 'old/alone0.md']) assert.ok(Math.abs(fs.statSync(path.join(s.vault, f)).mtimeMs - NOW) < 2, `${f} has the date of now`);
    const others = before.split('\n').filter((l) => !/^old\/(linked0|alone0)\.md:/.test(l));
    assert.deepEqual(state(s.vault).split('\n').filter((l) => !/^old\/(linked0|alone0)\.md:/.test(l)), others, 'the other notes keep text and date');
    assert.equal(review(s.vault, { now: NOW }).old_notes, 18);
    assert.ok(r.undo_file.startsWith(s.state), 'the undo record is outside the vault');
    assert.ok(!r.undo_file.startsWith(s.vault));
  } finally { cleanup(s); }
});

test('undo puts the dates back to the millisecond; a note edited after the renewal is left as it is and named', () => {
  const s = scene();
  try {
    const mtimes = (files) => files.map((f) => fs.statSync(path.join(s.vault, f)).mtimeMs);
    const files = ['old/linked1.md', 'old/linked2.md', 'old/alone1.md'];
    const was = mtimes(files);
    renew(s.vault, files, { apply: true, stateDir: s.state, now: NOW });
    fs.appendFileSync(path.join(s.vault, 'old/linked2.md'), 'edited after the renewal\n');
    const edited = fs.readFileSync(path.join(s.vault, 'old/linked2.md'), 'utf8');
    const p = undo(s.vault, { stateDir: s.state });
    assert.equal(p.apply, false);
    assert.equal(p.restored, 2);
    assert.deepEqual(p.changed_since.map((c) => c.path), ['old/linked2.md']);
    assert.ok(Math.abs(fs.statSync(path.join(s.vault, 'old/linked1.md')).mtimeMs - NOW) < 2, 'a preview of the undo changes nothing');
    const r = undo(s.vault, { apply: true, stateDir: s.state });
    assert.equal(r.restored, 2);
    for (const [i, f] of files.entries()) {
      if (f === 'old/linked2.md') assert.ok(Math.abs(fs.statSync(path.join(s.vault, f)).mtimeMs - NOW) < 2000, 'the edited note is not touched');
      else assert.ok(Math.abs(fs.statSync(path.join(s.vault, f)).mtimeMs - was[i]) < 1, `${f} has its old date`);
    }
    assert.equal(fs.readFileSync(path.join(s.vault, 'old/linked2.md'), 'utf8'), edited);
    assert.match(actionLines(r, 'undo').join('\n'), /left as it is {2}old\/linked2\.md: edited since the renewal/);
    assert.match(undo(s.vault, { apply: true, stateDir: s.state }).nothing, /no renewal/, 'a record is used once');
  } finally { cleanup(s); }
});

test('a path outside the vault, with "..", a hidden folder, a link, a missing note or a file that is not a note is refused, and nothing else is done', () => {
  const s = scene();
  try {
    const outside = path.join(s.base, 'outside.md');
    put(s.base, 'outside.md', 'outside\n', 500);
    const outsideDate = fs.statSync(outside).mtimeMs;
    fs.writeFileSync(path.join(s.vault, 'data.txt'), 'x');
    put(s.vault, '.hidden/h.md', 'hidden\n', 400);
    fs.writeFileSync(path.join(s.vault, 'a\\b.md'), 'a file whose name holds a backslash\n');
    fs.symlinkSync(path.join(s.vault, 'old/linked4.md'), path.join(s.vault, 'link.md'));
    const bad = ['../outside.md', outside, '/etc/hosts', 'old/../old/linked3.md', '.hidden/h.md', 'link.md', 'old/none.md', 'data.txt', 'old', 'a\\b.md', ''];
    const r = renew(s.vault, [...bad, 'old/linked3.md'], { apply: true, stateDir: s.state, now: NOW });
    assert.deepEqual(r.refused.map((x) => x.path).sort(), [...bad].sort());
    const why = Object.fromEntries(r.refused.map((x) => [x.path, x.reason]));
    assert.equal(why['link.md'], 'a link is not renewed', 'a link that points INSIDE the vault is refused as a link too');
    assert.match(why['old/../old/linked3.md'], /not a path inside the vault/);
    assert.match(why['a\\b.md'], /not a path inside the vault/, 'a backslash is refused even when such a file exists');
    assert.deepEqual(r.notes.map((n) => n.path), ['old/linked3.md']);
    assert.equal(fs.readFileSync(outside, 'utf8'), 'outside\n');
    assert.equal(undoDir({}, '/h'), '/h/.config/memorygrid/review-undo');
    assert.equal(undoDir({ XDG_CONFIG_HOME: '/x' }, '/h'), '/x/memorygrid/review-undo');
    assert.equal(fs.statSync(outside).mtimeMs, outsideDate, 'the file outside the vault keeps its date');
    assert.throws(() => renew(s.vault, [], { stateDir: s.state }), /name the notes to renew/);
  } finally { cleanup(s); }
});

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 39, T113): the limit is on the processor time of this process, not on the wall clock. review() is synchronous, so its processor time is its work; the wall
// clock also counts the time the process waits for a free core, which on a busy CI machine took 11 s for what costs 0.5 s (16 copies at once under 12 busy loops: 18 s of wall clock, 1.7 s of processor time).
test('20000 notes are reviewed in under 10 seconds of processor time', () => {
  const base = tmp();
  try {
    for (let i = 0; i < 20000; i++) put(base, `d${i % 50}/n${i}.md`, `# Note ${i}\n\nsome words ${i} ${i % 7 === 0 ? `[[n${i + 1}]]` : ''}\n`);
    for (let i = 0; i < 20000; i += 4) { const t = (NOW - 400 * DAY) / 1000; fs.utimesSync(path.join(base, `d${i % 50}/n${i}.md`), t, t); }
    const before = process.cpuUsage();
    const r = review(base, { now: NOW });
    const used = process.cpuUsage(before);
    const ms = Math.round((used.user + used.system) / 1000);
    assert.equal(r.old_notes, 5000);
    assert.ok(ms < 10_000, `${ms} ms of processor time`);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('`mg memory review` lists, and renews and undoes only with --apply, with its record in the config folder, not in the vault', () => {
  const s = scene();
  const home = tmp();
  try {
    const env = { PATH: process.env.PATH, HOME: home, MG_MEMORY_VAULT: s.vault };
    const run = (...args) => spawnSync(process.execPath, [MG, 'memory', 'review', ...args], { env, encoding: 'utf8' });
    const listed = JSON.parse(run('--json', '--top=4').stdout);
    assert.equal(listed.shown, 4);
    assert.ok(listed.notes.every((n) => n.path.startsWith('old/linked')));
    const before = state(s.vault);
    const p = run('--renew', 'old/linked5.md', '--json');
    assert.equal(p.status, 0, p.stderr);
    assert.equal(JSON.parse(p.stdout).apply, false);
    assert.equal(state(s.vault), before);
    const a = JSON.parse(run('--renew', 'old/linked5.md', '--apply', '--json').stdout);
    assert.ok(a.undo_file.startsWith(undoDir({}, home)), a.undo_file);
    assert.notEqual(state(s.vault), before);
    const u = JSON.parse(run('--undo', '--apply', '--json').stdout);
    assert.equal(u.restored, 1);
    assert.equal(state(s.vault).split('\n').filter((l) => l.startsWith('old/linked5.md:')).map((l) => l.split(':')[1]).join(), before.split('\n').filter((l) => l.startsWith('old/linked5.md:')).map((l) => l.split(':')[1]).join());
    assert.notEqual(run('--renew', '--undo').status, 0);
    assert.match(run('--days=0').stderr, /--days must be a whole number from 1 to 36500/);
    assert.match(run('stray.md').stderr, /to renew notes write/);
  } finally { cleanup(s); fs.rmSync(home, { recursive: true, force: true }); }
});

test('a note exactly as old as the limit is listed; one day younger is not', () => {
  const base = tmp();
  try {
    put(base, 'edge.md', '# Edge\n\ntext\n', 180);
    put(base, 'younger.md', '# Younger\n\ntext\n', 179);
    assert.deepEqual(review(base, { days: 180, now: NOW }).notes.map((n) => n.path), ['edge.md']);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a folder that is a link to somewhere else cannot be used to renew a file outside the vault', () => {
  const s = scene();
  try {
    const away = path.join(s.base, 'away');
    put(away, 'x.md', 'away\n', 500);
    const date = fs.statSync(path.join(away, 'x.md')).mtimeMs;
    fs.symlinkSync(away, path.join(s.vault, 'via'));
    const r = renew(s.vault, ['via/x.md'], { apply: true, stateDir: s.state, now: NOW });
    assert.deepEqual(r.refused.map((x) => x.reason), ['outside the vault']);
    assert.equal(r.notes.length, 0);
    assert.equal(fs.statSync(path.join(away, 'x.md')).mtimeMs, date);
  } finally { cleanup(s); }
});

test('the undo of one vault never touches the notes of another', () => {
  const a = scene();
  const b = scene();
  try {
    const state = path.join(a.base, 'shared-state');
    renew(a.vault, ['old/linked1.md'], { apply: true, stateDir: state, now: NOW });
    const bNote = path.join(b.vault, 'old/linked1.md');
    const bDate = fs.statSync(bNote).mtimeMs;
    const r = undo(b.vault, { apply: true, stateDir: state });
    assert.match(r.nothing, /no renewal of this vault/);
    assert.equal(fs.statSync(bNote).mtimeMs, bDate);
    assert.equal(undo(a.vault, { apply: true, stateDir: state }).restored, 1);
  } finally { cleanup(a); cleanup(b); }
});
