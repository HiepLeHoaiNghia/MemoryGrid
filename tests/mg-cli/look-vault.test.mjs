// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 54, threshold T151). living-docs-exempt — test of lookVaultRoot and of --vault on the commands of `mg memory` that only look.
//
// Found by an agent using mg-engine: with a real vault set to `read` and a small sample vault set to `read-write`, `mg_hygiene` reported the 46 notes of the sample, because every command
// of the care group used "the first writable vault". A command that only looks must be able to look at a `read` vault; a command that writes must keep writing only where writing is allowed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MG_ROOT } from '../_root.mjs';
import { lookVaultRoot, defaultVaultRoot } from '../../scripts/memory-core/vaults.mjs';

const MG = path.join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');
const OLD = new Date('2024-01-01T01:01:00Z');

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-lookvault-')));
  const home = path.join(root, 'home');
  const real = path.join(root, 'real'); // the person's own vault: mode read
  const sample = path.join(root, 'sample'); // a small vault that may be written: mode read-write
  const work = path.join(root, 'work');
  for (const d of [path.join(home, '.config', 'memorygrid'), path.join(real, 'notes'), path.join(sample, 'notes'), work]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.config', 'memorygrid', 'vaults.yaml'), `vaults:\n  - name: real\n    path: ${JSON.stringify(real)}\n    mode: read\n  - name: sample\n    path: ${JSON.stringify(sample)}\n    mode: read-write\n`);
  const put = (dir, name, text, when) => { const p = path.join(dir, 'notes', name); fs.writeFileSync(p, text); if (when) fs.utimesSync(p, when, when); return p; };
  put(real, 'billing-a.md', '# Billing\nThe billing worker retries a failed invoice three times and then emails the account owner so that no payment is lost by accident. See [[no-such-note]].\n');
  put(real, 'billing-b.md', '# Billing again\nThe billing worker retries a failed invoice three times and then emails the account owner so that no payment is lost by accident today.\n');
  const oldNote = put(real, 'old.md', '# Old\nA note nobody touched for a very long time about coffee beans and where to keep them.\n', OLD);
  put(sample, 'welcome.md', '# Welcome\nA short sample note about nothing in particular.\n');
  const env = { PATH: process.env.PATH, HOME: home };
  const run = (...args) => spawnSync(process.execPath, [MG, 'memory', ...args], { env, cwd: work, encoding: 'utf8' });
  const json = (...args) => { const r = run(...args, '--json'); assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`); return JSON.parse(r.stdout); };
  return { root, home, real, sample, oldNote, env, run, json };
}
const done = (f) => fs.rmSync(f.root, { recursive: true, force: true });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const noTime = (v) => JSON.parse(JSON.stringify(v, (k, x) => (/_at$/.test(k) ? undefined : x)));

test('T151 a: hygiene looks at the first vault of the file, the real one that is read, not the small writable one; --vault picks the other', () => {
  const f = fixture();
  try {
    const byDefault = noTime(f.json('hygiene'));
    const real = noTime(f.json('hygiene', '--vault=real'));
    const sample = noTime(f.json('hygiene', '--vault=sample'));
    assert.equal(byDefault.counts.broken_links, 1, 'the broken link of the real vault is found without naming the vault');
    assert.ok(same(byDefault, real), 'with no name it is the first vault');
    assert.equal(sample.counts.broken_links, 0);
    assert.ok(!same(byDefault, sample), 'the other vault gives its own report');
  } finally { done(f); }
});

test('T151 b: a name that is not a vault is refused and the answer names the vaults there are; a name that is not a plain name is refused', () => {
  const f = fixture();
  try {
    const r = f.run('hygiene', '--vault=nope', '--json');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /no vault named "nope".*real, sample/);
    for (const bad of ['../x', 'a b', '', '-x', 'x'.repeat(65), 'a;b']) {
      const x = f.run('hygiene', `--vault=${bad}`, '--json');
      assert.notEqual(x.status, 0, JSON.stringify(bad));
      assert.match(x.stderr, /--vault must be the name of a vault|no vault named/);
    }
  } finally { done(f); }
});

test('T151 c: consolidate, dream, conflicts and the list of old notes look at the first vault by default too, and --vault picks another', () => {
  const f = fixture();
  try {
    for (const cmd of ['consolidate', 'dream', 'conflicts', 'review']) {
      const byDefault = noTime(f.json(cmd));
      assert.ok(same(byDefault, noTime(f.json(cmd, '--vault=real'))), `${cmd}: no name is the first vault`);
    }
    assert.ok(!same(noTime(f.json('consolidate')), noTime(f.json('consolidate', '--vault=sample'))), 'the two billing notes make a group in the real vault only');
    const old = f.json('review');
    assert.ok(JSON.stringify(old).includes('old.md'), 'the old note of the real vault is on the list');
    assert.ok(!JSON.stringify(f.json('review', '--vault=sample')).includes('old.md'));
  } finally { done(f); }
});

test('T151 d: renewing and undoing still work only in the writable vault: the old note of the read vault is refused and keeps its date; --vault is refused with them', () => {
  const f = fixture();
  try {
    const before = fs.statSync(f.oldNote).mtimeMs;
    const r = f.json('review', '--renew', 'notes/old.md', '--apply');
    assert.equal(r.renewed, 0);
    assert.match(JSON.stringify(r.refused), /there is no such note/);
    assert.equal(fs.statSync(f.oldNote).mtimeMs, before, 'a vault that is read is never written into');
    for (const flag of ['--renew', '--undo']) {
      const x = f.run('review', flag, 'notes/old.md', '--vault=real', '--json');
      assert.notEqual(x.status, 0, flag);
      assert.match(x.stderr, /--vault is for the list of old notes/);
    }
  } finally { done(f); }
});

test('T151 e: with one writable vault, or with no vaults file, a command that looks gets the same folder as before', () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.home, '.config', 'memorygrid', 'vaults.yaml'), `vaults:\n  - name: only\n    path: ${JSON.stringify(f.sample)}\n    mode: read-write\n`);
    const mine = { ...f.env, MG_MEMORY_VAULTS_FILE: path.join(f.home, '.config', 'memorygrid', 'vaults.yaml') }; // these calls run in this process, which would read the real file of whoever runs the test
    assert.equal(lookVaultRoot(mine), defaultVaultRoot(mine));
    assert.equal(lookVaultRoot(mine, { name: 'only' }), f.sample);
    const bare = { PATH: process.env.PATH, HOME: path.join(f.root, 'nobody'), MG_MEMORY_VAULTS_FILE: path.join(f.root, 'nobody', 'vaults.yaml'), MG_MEMORY_VAULT: f.real };
    assert.equal(lookVaultRoot(bare), defaultVaultRoot(bare), 'no vaults file: the same as ever');
    assert.throws(() => lookVaultRoot(bare, { name: 'only' }), /there is no vaults.yaml/);
  } finally { done(f); }
});

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 55, T154): the refusal of --renew says why a note of a read vault is "no such note".
const SAYS_NO = 'there is no such note';

test('T154 a: a note of the read vault is refused with the name of the vault renew works in and the ones it only looks at; its date is not touched', () => {
  const f = fixture();
  try {
    const before = fs.statSync(f.oldNote).mtimeMs;
    const r = f.json('review', '--renew', 'notes/old.md');
    assert.equal(r.renewed, 0);
    assert.equal(r.refused.length, 1);
    assert.ok(r.refused[0].reason.startsWith(SAYS_NO), r.refused[0].reason);
    assert.match(r.refused[0].reason, /"sample".*read-write.*\(real\)/);
    assert.equal(fs.statSync(f.oldNote).mtimeMs, before);
  } finally { done(f); }
});

test('T154 b, c, d: with one vault or no vaults file the reason is as it was; another reason is as it was; a real note of the writable vault is renewed with no hint', () => {
  const f = fixture();
  try {
    const file = path.join(f.home, '.config', 'memorygrid', 'vaults.yaml');
    const two = fs.readFileSync(file, 'utf8');
    const bad = f.json('review', '--renew', '../x.md');
    assert.ok(!bad.refused[0].reason.includes('read-write') && bad.refused[0].reason !== SAYS_NO, `another reason keeps its words: ${bad.refused[0].reason}`);
    const ok = f.json('review', '--renew', 'notes/welcome.md');
    assert.equal(ok.renewed, 1);
    assert.deepEqual(ok.refused, []);
    fs.writeFileSync(file, `vaults:\n  - name: only\n    path: ${JSON.stringify(f.sample)}\n    mode: read-write\n`);
    assert.equal(f.json('review', '--renew', 'notes/old.md').refused[0].reason, SAYS_NO, 'one vault: as it was');
    fs.rmSync(file);
    const env = { PATH: process.env.PATH, HOME: f.home, MG_MEMORY_VAULT: f.sample };
    const none = spawnSync(process.execPath, [MG, 'memory', 'review', '--renew', 'notes/old.md', '--json'], { env, cwd: path.join(f.root, 'work'), encoding: 'utf8' });
    assert.equal(JSON.parse(none.stdout).refused[0].reason, SAYS_NO, `no vaults file: as it was (${none.stderr})`);
    fs.writeFileSync(file, two);
  } finally { done(f); }
});
