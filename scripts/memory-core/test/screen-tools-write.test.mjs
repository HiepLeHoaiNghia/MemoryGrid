// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, threshold T139). living-docs-exempt — test of the five write tools of scripts/memory-core/screen-tools.mjs and of agent-write.mjs.
//
// What matters: without `apply:true` nothing changes; with `apply:true` and the flag off nothing runs (not even a program); with the flag on the change happens and its undo
// brings back the exact old state; a bad argument starts no program; no tool can switch the flag on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SCREEN_TOOL_NAMES, callScreenTool, argvFor, MG_PATH } from '../screen-tools.mjs';
import { agentWriteOn, agentWritePath, setAgentWrite } from '../agent-write.mjs';

const OLD = new Date('2024-01-01T01:01:00Z');
function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-screenwrite-')));
  const home = path.join(root, 'home');
  const vault = path.join(root, 'vault');
  fs.mkdirSync(path.join(home, '.config', 'memorygrid'), { recursive: true });
  fs.mkdirSync(path.join(vault, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config', 'memorygrid', 'vaults.yaml'), `vaults:\n  - name: mine\n    path: ${JSON.stringify(vault)}\n`);
  const note = path.join(vault, 'notes', 'old.md');
  fs.writeFileSync(note, '# Old\nThis note was last touched a long time ago.\n');
  fs.utimesSync(note, OLD, OLD);
  // a program that only leaves a mark when it is started, to prove a refused call starts nothing
  const mark = path.join(root, 'started.txt');
  const fake = path.join(root, 'fake-mg.mjs');
  fs.writeFileSync(fake, `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(mark)}, process.argv.slice(2).join(' ') + '\\n'); console.log('{}');\n`);
  return { root, home, vault, note, mark, fake, env: { PATH: process.env.PATH, HOME: home } };
}
function hashTree(dir, skip = ['.cache', '.npm']) {
  const h = createHash('sha1');
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (skip.includes(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { h.update(path.relative(dir, p)); h.update(fs.readFileSync(p)); }
    }
  };
  walk(dir);
  return h.digest('hex');
}
const state = (f) => `${hashTree(f.vault)}:${hashTree(f.home)}:${fs.statSync(f.note).mtimeMs}`;
const answer = (r) => JSON.parse(r.content[0].text);
const direct = (argv, env) => {
  const r = spawnSync(process.execPath, [MG_PATH, ...argv], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};
// An engine has no preset of its own until a person imports one, so there may be none: the tests that need a real one say so and skip that part.
const firstPreset = (f) => direct(['brain', 'preset', 'list', '--json'], f.env).presets.find((p) => !p.loaded)?.id ?? null;
const done = (f) => fs.rmSync(f.root, { recursive: true, force: true });

test('T139 a: no tool can switch the flag on', () => {
  assert.equal([...SCREEN_TOOL_NAMES].filter((n) => /agent|write|flag|allow/.test(n)).length, 0, [...SCREEN_TOOL_NAMES].join(','));
  for (const name of SCREEN_TOOL_NAMES) assert.throws(() => argvFor(name, { agentWrite: true }), /unknown argument/);
});

test('T139 b: without apply every write tool only previews: the vault, the configuration and the dates stay as they were', async () => {
  const f = fixture();
  try {
    const preset = firstPreset(f) ?? 'no-such-preset'; // with none, the preview is the command's own "does not exist" and still must change nothing
    const before = state(f);
    const calls = [
      ['mg_review_renew', { paths: ['notes/old.md'] }, (a) => a.apply === false && a.renewed === 1],
      ['mg_review_renew', { paths: ['notes/old.md'], apply: false }, (a) => a.apply === false],
      ['mg_brain_preset_add', { ids: [preset] }, (a) => a.applied === false && a.added.length > 0],
      ['mg_brain_preset_remove', { ids: [preset] }, () => true],
      ['mg_review_undo', {}, () => true],
      ['mg_brain_undo', {}, () => true],
    ];
    for (const [name, args, ok] of calls) {
      const r = await callScreenTool(name, args, { env: f.env });
      // an undo with nothing to undo is the command's own refusal; a preview of the others is an answer
      if (!r.isError) assert.ok(ok(answer(r)), `${name} ${JSON.stringify(args)} -> ${r.content[0].text.slice(0, 200)}`);
      assert.equal(state(f), before, `${name} changed something without apply`);
    }
  } finally { done(f); }
});

test('T139 c: apply:true with the flag off is refused and starts no program', async () => {
  const f = fixture();
  try {
    assert.equal(agentWriteOn(f.env, f.home), false, 'off by default');
    const before = state(f);
    for (const [name, args] of [['mg_review_renew', { paths: ['notes/old.md'], apply: true }], ['mg_review_undo', { apply: true }], ['mg_brain_preset_add', { ids: ['x'], apply: true }], ['mg_brain_preset_remove', { ids: ['x'], apply: true }], ['mg_brain_undo', { apply: true }]]) {
      const r = await callScreenTool(name, args, { env: f.env, mgPath: f.fake });
      assert.equal(r.isError, true, name);
      assert.match(r.content[0].text, /mg memory agent-write on/, name);
    }
    assert.equal(fs.existsSync(f.mark), false, 'a refused call started a program');
    assert.equal(state(f), before);
  } finally { done(f); }
});

test('T139 d: with the flag on, apply:true changes things and each undo brings back exactly the old state', async () => {
  const f = fixture();
  try {
    setAgentWrite(true, f.env, f.home);
    const oldMtime = fs.statSync(f.note).mtimeMs;
    const renewed = await callScreenTool('mg_review_renew', { paths: ['notes/old.md'], apply: true }, { env: f.env });
    assert.ok(!renewed.isError, renewed.content?.[0]?.text);
    assert.equal(answer(renewed).apply, true);
    assert.ok(fs.statSync(f.note).mtimeMs > oldMtime + 86_400_000, 'the modification date moved');
    const undone = await callScreenTool('mg_review_undo', { apply: true }, { env: f.env });
    assert.ok(!undone.isError, undone.content?.[0]?.text);
    assert.equal(fs.statSync(f.note).mtimeMs, oldMtime, 'the old date is back, to the millisecond');

    const preset = firstPreset(f);
    if (preset) {
      const config = hashTree(f.home);
      const statusBefore = direct(['brain', 'status', '--json'], f.env);
      const added = await callScreenTool('mg_brain_preset_add', { ids: [preset], apply: true }, { env: f.env });
      assert.ok(!added.isError, added.content?.[0]?.text);
      assert.equal(answer(added).applied, true);
      assert.notEqual(hashTree(f.home), config, 'the configuration changed');
      const back = await callScreenTool('mg_brain_undo', { apply: true }, { env: f.env });
      assert.ok(!back.isError, back.content?.[0]?.text);
      // `brain undo` puts the configuration back and keeps the story: the journal holds the undone entry (by design), so compare what is in force, not every file
      assert.deepEqual(direct(['brain', 'status', '--json'], f.env), statusBefore, 'the presets and features in force are back');
      assert.equal(fs.existsSync(path.join(f.home, '.config', 'memorygrid', 'brain.yaml')), false, 'the file that held the change is gone, as before');
    } else {
      // no preset in this tree (an engine): asking for one is refused by the command itself, and nothing changes
      const before = hashTree(f.home);
      const none = await callScreenTool('mg_brain_preset_add', { ids: ['no-such-preset'], apply: true }, { env: f.env });
      assert.equal(none.isError, true);
      assert.equal(hashTree(f.home), before);
    }

    // and turned off again, the same call is refused again
    setAgentWrite(false, f.env, f.home);
    const refused = await callScreenTool('mg_review_renew', { paths: ['notes/old.md'], apply: true }, { env: f.env });
    assert.equal(refused.isError, true);
  } finally { done(f); }
});

test('T139 e: the preview of a tool is the answer of the command for the same data', async () => {
  const f = fixture();
  try {
    const preset = firstPreset(f);
    for (const [name, args, argv] of [
      ['mg_review_renew', { paths: ['notes/old.md'] }, ['memory', 'review', '--renew', 'notes/old.md', '--json']],
      ...(preset ? [['mg_brain_preset_add', { ids: [preset] }, ['brain', 'preset', 'add', preset, '--json']]] : []),
    ]) {
      const r = await callScreenTool(name, args, { env: f.env });
      assert.deepEqual(answer(r), direct(argv, f.env), name);
    }
  } finally { done(f); }
});

test('T139 f: a bad argument starts no program', async () => {
  const f = fixture();
  try {
    setAgentWrite(true, f.env, f.home); // even with the flag on, a bad argument never gets to a program
    const bad = [
      ['mg_review_renew', { paths: ['../x.md'] }],
      ['mg_review_renew', { paths: ['/etc/passwd.md'] }],
      ['mg_review_renew', { paths: ['notes/a.txt'] }],
      ['mg_review_renew', { paths: ['-rf.md'] }],
      ['mg_review_renew', { paths: ['notes/a.md\n--apply'] }],
      ['mg_review_renew', { paths: ['notes//a.md'] }],
      ['mg_review_renew', { paths: Array.from({ length: 21 }, (_, i) => `notes/${i}.md`) }],
      ['mg_review_renew', { paths: [] }],
      ['mg_review_renew', {}],
      ['mg_review_renew', { paths: 'notes/a.md' }],
      ['mg_review_renew', { paths: ['notes/a.md'], apply: 'yes' }],
      ['mg_review_renew', { paths: ['notes/a.md'], force: true }],
      ['mg_brain_preset_add', { ids: ['Dev'] }],
      ['mg_brain_preset_add', { ids: ['a;b'] }],
      ['mg_brain_preset_add', { ids: ['--apply'] }],
      ['mg_brain_preset_remove', { ids: Array.from({ length: 11 }, (_, i) => `p${i}`) }],
      ['mg_brain_undo', { ids: ['x'] }],
      ['mg_review_undo', { apply: 1 }],
    ];
    for (const [name, args] of bad) {
      const r = await callScreenTool(name, args, { env: f.env, mgPath: f.fake });
      assert.equal(r.isError, true, `${name} ${JSON.stringify(args).slice(0, 80)} was not refused`);
    }
    assert.equal(fs.existsSync(f.mark), false, 'a bad argument started a program');
  } finally { done(f); }
});

test('T139 g: the flag is off by default, only the word on turns it on, the file is private, and the command says the truth', () => {
  const f = fixture();
  try {
    const file = agentWritePath(f.env, f.home);
    assert.equal(file, path.join(f.home, '.config', 'memorygrid', 'agent-write'));
    assert.equal(agentWriteOn(f.env, f.home), false);
    setAgentWrite(true, f.env, f.home);
    assert.equal(agentWriteOn(f.env, f.home), true);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    for (const text of ['', 'yes', 'true', '1', 'ON', 'on please']) {
      fs.writeFileSync(file, text);
      assert.equal(agentWriteOn(f.env, f.home), false, `"${text}" must count as off`);
    }
    fs.writeFileSync(file, '  on \n');
    assert.equal(agentWriteOn(f.env, f.home), true, 'the word on, with spaces around, is on');
    const run = (...a) => spawnSync(process.execPath, [MG_PATH, 'memory', 'agent-write', ...a], { env: f.env, encoding: 'utf8' });
    assert.equal(JSON.parse(run('status', '--json').stdout).on, true);
    assert.equal(JSON.parse(run('off', '--json').stdout).on, false);
    assert.equal(fs.existsSync(file), false);
    assert.equal(JSON.parse(run('on', '--json').stdout).on, true);
    assert.equal(JSON.parse(run('--json').stdout).on, true, 'no word means status');
    assert.notEqual(run('maybe').status, 0, 'an unknown word is refused');
  } finally { done(f); }
});
