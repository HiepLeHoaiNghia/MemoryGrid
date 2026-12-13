// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 54, threshold T152). living-docs-exempt — test of the `vault` argument of the five care tools of scripts/memory-core/screen-tools.mjs.
//
// An agent once got the report of a 46-note sample vault when it asked about the real one, and had no way to say which vault it meant. The five tools that look at notes take the name of a vault.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { argvFor, callScreenTool, MG_PATH, SCREEN_TOOL_DEFS } from '../screen-tools.mjs';

const TOOLS = [['mg_hygiene', 'hygiene'], ['mg_consolidate', 'consolidate'], ['mg_conflicts', 'conflicts'], ['mg_review', 'review'], ['mg_dream', 'dream']];

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-toolvault-')));
  const home = path.join(root, 'home');
  const real = path.join(root, 'real');
  const sample = path.join(root, 'sample');
  const work = path.join(root, 'work');
  for (const d of [path.join(home, '.config', 'memorygrid'), path.join(real, 'notes'), path.join(sample, 'notes'), work]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.config', 'memorygrid', 'vaults.yaml'), `vaults:\n  - name: real\n    path: ${JSON.stringify(real)}\n    mode: read\n  - name: sample\n    path: ${JSON.stringify(sample)}\n    mode: read-write\n`);
  fs.writeFileSync(path.join(real, 'notes', 'a.md'), '# A\nSee [[no-such-note]] for the details of the billing worker.\n');
  fs.writeFileSync(path.join(sample, 'notes', 'welcome.md'), '# Welcome\nA short sample note.\n');
  const mark = path.join(root, 'started.txt');
  const fake = path.join(root, 'fake-mg.mjs');
  fs.writeFileSync(fake, `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(mark)}, process.argv.slice(2).join(' ') + '\\n'); console.log('{}');\n`);
  return { root, work, mark, fake, env: { PATH: process.env.PATH, HOME: home } };
}
const done = (f) => fs.rmSync(f.root, { recursive: true, force: true });
const noTime = (v) => JSON.parse(JSON.stringify(v, (k, x) => (/_at$/.test(k) ? undefined : x)));

test('T152 a: the five tools that look at notes take a vault name and pass it as --vault=<name>; the others do not take one', () => {
  for (const [tool, command] of TOOLS) {
    assert.deepEqual(argvFor(tool, { vault: 'real' }), ['memory', command, '--vault=real', '--json'], tool);
    assert.deepEqual(argvFor(tool, {}), ['memory', command, '--json'], `${tool}: with no name it is the command as it was`);
    const def = SCREEN_TOOL_DEFS.find((d) => d.name === tool);
    assert.equal(def.inputSchema.properties.vault.type, 'string', tool);
  }
  for (const other of ['mg_status', 'mg_kg_list', 'mg_features_list', 'mg_brain_status']) assert.throws(() => argvFor(other, { vault: 'real' }), /unknown argument: vault/, other);
});

test('T152 b: a bad name starts no program, and a key that was not declared is still refused', async () => {
  const f = fixture();
  try {
    for (const [tool] of TOOLS) {
      for (const bad of ['../x', 'a b', '', '-x', 'a;b', 'x'.repeat(65), 5, null, ['real']]) {
        const r = await callScreenTool(tool, { vault: bad }, { env: f.env, cwd: f.work, mgPath: f.fake });
        assert.equal(r.isError, true, `${tool} ${JSON.stringify(bad)}`);
      }
      const r = await callScreenTool(tool, { vault: 'real', path: '/etc' }, { env: f.env, cwd: f.work, mgPath: f.fake });
      assert.equal(r.isError, true, `${tool}: path is not an argument`);
    }
    assert.equal(fs.existsSync(f.mark), false, 'a refused call started a program');
  } finally { done(f); }
});

test('T152 c: with no name the tool sees the first vault, with a name the vault named, and each answer is the answer of the command', async () => {
  const f = fixture();
  try {
    const direct = (...args) => { const r = spawnSync(process.execPath, [MG_PATH, ...args, '--json'], { env: f.env, cwd: f.work, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
    const viaTool = async (args) => { const r = await callScreenTool('mg_hygiene', args, { env: f.env, cwd: f.work }); assert.ok(!r.isError, r.content?.[0]?.text); return JSON.parse(r.content[0].text); };
    const byDefault = await viaTool({});
    assert.equal(byDefault.counts.broken_links, 1, 'the real vault, which is read, is the one looked at');
    assert.deepEqual(noTime(byDefault), noTime(direct('memory', 'hygiene')));
    assert.deepEqual(noTime(await viaTool({ vault: 'sample' })), noTime(direct('memory', 'hygiene', '--vault=sample')));
    assert.equal((await viaTool({ vault: 'sample' })).counts.broken_links, 0);
    const none = await callScreenTool('mg_hygiene', { vault: 'nope' }, { env: f.env, cwd: f.work });
    assert.equal(none.isError, true);
    assert.match(none.content[0].text, /real, sample/, 'the answer names the vaults there are');
  } finally { done(f); }
});
