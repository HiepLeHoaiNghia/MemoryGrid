// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 20, thresholds T36 and T39). living-docs-exempt — see the plan.
// The provider that runs a command the person typed. The "model" here is a small node program written to a temp folder, so what reaches it and what it may do is known.
// Runs in the private repository and in the engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { splitCommand, chatCli, describeCli, CLI_SUGGESTIONS, PROVIDERS } from '../skill-eval-providers.mjs';
import { MG_ROOT } from '../../../tests/_root.mjs';

const MG = path.join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');
const temp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-cli-prov-'));
const q = (s) => JSON.stringify(s);

/** A program file in `dir`; returns the command line that starts it. */
const program = (dir, name, body) => { const f = path.join(dir, `${name}.cjs`); fs.writeFileSync(f, body); return `${q(process.execPath)} ${q(f)}`; };

test('T36a: the command is split like a shell splits quotes, without a shell: ; && | $() > stay words', () => {
  assert.deepEqual(splitCommand('claude -p --model haiku'), ['claude', '-p', '--model', 'haiku']);
  assert.deepEqual(splitCommand(`a "b c" 'd e' f\\ g "h\\"i" ''`), ['a', 'b c', 'd e', 'f g', 'h"i', '']);
  assert.deepEqual(splitCommand('x ; rm -rf / && echo $(id) | cat > f'), ['x', ';', 'rm', '-rf', '/', '&&', 'echo', '$(id)', '|', 'cat', '>', 'f']);
  assert.deepEqual(splitCommand('  spaced   out  '), ['spaced', 'out']);
  assert.throws(() => splitCommand('a "b'), /never closed/);
  assert.throws(() => splitCommand("a 'b"), /never closed/);
  assert.throws(() => splitCommand('a b\\'), /backslash/);
  assert.throws(() => splitCommand('   '), /empty/);
  assert.throws(() => splitCommand('a\u0007b'), /control character/);
});

test('T36b: the question goes to stdin, or into a {prompt} word with stdin empty; stdout is the answer', async () => {
  const dir = temp();
  try {
    const echo = program(dir, 'echo', "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{console.log(JSON.stringify({argv:process.argv.slice(2),stdin:s}));});");
    const viaStdin = JSON.parse(await chatCli({ command: `${echo} --flag`, system: 'SYS TEXT', user: 'USER TEXT' }));
    assert.deepEqual(viaStdin.argv, ['--flag']);
    assert.ok(viaStdin.stdin.includes('SYS TEXT') && viaStdin.stdin.includes('USER TEXT'));
    const viaWord = JSON.parse(await chatCli({ command: `${echo} -p {prompt} --end`, system: 'SYS TEXT', user: 'USER TEXT' }));
    assert.equal(viaWord.stdin, '');
    assert.equal(viaWord.argv[0], '-p');
    assert.ok(viaWord.argv[1].includes('SYS TEXT') && viaWord.argv[1].includes('USER TEXT'));
    assert.equal(viaWord.argv[2], '--end');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T36a: nothing but the first word is started: a ; and what follows is an argument of the program', async () => {
  const dir = temp();
  try {
    const marker = path.join(dir, 'ran');
    const echo = program(dir, 'echo', "console.log(JSON.stringify(process.argv.slice(2)));");
    const got = JSON.parse(await chatCli({ command: `${echo} ; node -e ${q(`require('fs').writeFileSync('${marker}','x')`)}`, system: 's', user: 'u' }));
    assert.equal(got[0], ';');
    assert.equal(fs.existsSync(marker), false, 'nothing ran after the ;');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T36c: a failing, silent, missing, slow or noisy command is an error that says why, never an answer', async () => {
  const dir = temp();
  try {
    const fail = program(dir, 'fail', "console.error('login expired please sign in');process.exit(3);");
    await assert.rejects(chatCli({ command: fail, system: 's', user: 'u' }), /exited with 3: login expired please sign in/);
    const failOut = program(dir, 'failout', "console.log('Failed to authenticate');process.exit(1);");
    await assert.rejects(chatCli({ command: failOut, system: 's', user: 'u' }), /exited with 1: Failed to authenticate/);
    const silent = program(dir, 'silent', 'process.exit(0);');
    await assert.rejects(chatCli({ command: silent, system: 's', user: 'u' }), /printed no answer/);
    await assert.rejects(chatCli({ command: 'definitely-not-a-program-xyz', system: 's', user: 'u' }), /was not found/);
    const noisy = program(dir, 'noisy', "process.stdout.write('x'.repeat(1_200_000));");
    await assert.rejects(chatCli({ command: noisy, system: 's', user: 'u' }), /printed more than 1000000 bytes/);
    const deaf = program(dir, 'deaf', 'process.exit(0);'); // never reads its input: the closed pipe must not crash the caller
    await assert.rejects(chatCli({ command: deaf, system: 's', user: 'x'.repeat(5_000_000) }), /printed no answer/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T36c: on a timeout the whole process group is killed, including what the command started', async () => {
  const dir = temp();
  try {
    const pidFile = path.join(dir, 'pids');
    // A shell script, not a Node file: it writes the pids within milliseconds, however late Node is to start on a busy machine (a Node program that needed more than the 700 ms limit to start was
    // stopped before it wrote the file: ENOENT on the CI runner). plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 38, T110)
    const script = path.join(dir, 'slow.sh');
    fs.writeFileSync(script, `#!/bin/sh\nsleep 1000 &\necho "$$ $!" > ${q(pidFile)}\nwait\n`, { mode: 0o755 });
    const slow = `/bin/sh ${q(script)}`;
    await assert.rejects(chatCli({ command: slow, system: 's', user: 'u', timeoutMs: 1400 }), /no answer within 1 s and was stopped/);
    await new Promise((r) => setTimeout(r, 300));
    const [parent, grandchild] = fs.readFileSync(pidFile, 'utf8').split(' ').map(Number);
    try {
      for (const pid of [parent, grandchild]) assert.throws(() => process.kill(pid, 0), `process ${pid} is gone`);
    } finally {
      // If the group was NOT killed (a regression), the sleeping grandchild would hold the test run open for 1000 s instead of failing it: put it down either way.
      for (const pid of [parent, grandchild]) {
        try { process.kill(pid, 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH') throw e; }
      }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T36e: a report keeps the program name and the number of words, never the words', () => {
  const d = describeCli({ command: `/usr/local/bin/claude -p --header "token-abc123-secret"`, model: 'haiku' });
  assert.deepEqual(d, { kind: 'cli', model: 'haiku', host: 'command on this machine', program: 'claude', args: 3 });
  assert.ok(!JSON.stringify(d).includes('abc123') && !JSON.stringify(d).includes('/usr/local'));
  assert.equal(describeCli({ command: 'x' }).model, '');
});

test('T37: the provider list names cli and offers two commands to start from, each one valid', () => {
  assert.equal(PROVIDERS.cli.needsKey, false);
  assert.equal(CLI_SUGGESTIONS.length, 2);
  assert.deepEqual(CLI_SUGGESTIONS.map((s) => splitCommand(s.command)[0]), ['claude', 'codex']);
  assert.ok(splitCommand(CLI_SUGGESTIONS[0].command).includes('--tools'), 'the Claude command turns the tools off');
});

function mgRun(dir, args, extra = {}) {
  const vaultFile = path.join(dir, 'vaults.yaml');
  const notes = path.join(dir, 'notes');
  fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(vaultFile, `vaults:\n  - name: t\n    path: ${q(notes)}\n`);
  const env = { PATH: process.env.PATH, HOME: dir, MG_MEMORY_VAULTS_FILE: vaultFile, ...extra };
  const r = spawnSync(process.execPath, ['--no-warnings', MG, 'skill', 'eval', 'memory-recall', ...args], { env, encoding: 'utf8', timeout: 120_000 });
  return { code: r.status, out: r.stdout, err: r.stderr, notes };
}

test('T36d, T36f: without --yes nothing starts and the split command is shown; a wrong --expect-calls, a bad quote, an empty command and mixed providers start nothing', () => {
  const dir = temp();
  try {
    const marker = path.join(dir, 'started');
    const cmd = program(dir, 'mark', `require('fs').appendFileSync(${q(marker)},'x');console.log('CALL memory_search {}');`);
    const dry = mgRun(dir, ['--provider=cli', `--command=${cmd} ; echo`]);
    assert.notEqual(dry.code, 0);
    assert.match(dry.err, /not run: this would start \[/);
    assert.match(dry.err, /";"/, 'the ; is shown as a word of its own');
    assert.match(dry.err, /24 times/);
    for (const args of [
      ['--provider=cli', `--command=${cmd}`, '--yes', '--expect-calls=5'],
      ['--provider=cli', '--command=a "b', '--yes'],
      ['--provider=cli', '--command=  ', '--yes'],
      ['--provider=cli', '--yes'],
      ['--provider=ollama', '--model=m', `--command=${cmd}`, '--yes'],
      ['--provider=cli', `--command=${cmd}`, '--base-url=http://x', '--yes'],
      ['--provider=cli', `--command=${cmd}`, '--timeout=0', '--yes'],
    ]) assert.notEqual(mgRun(dir, args).code, 0, args.join(' '));
    assert.equal(fs.existsSync(marker), false, 'the command was never started');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T36: a full run asks every case twice, with and without the skill; the report names the program and holds no word of the command', () => {
  const dir = temp();
  try {
    const log = path.join(dir, 'questions');
    const cmd = program(dir, 'model', `let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{require('fs').appendFileSync(${q(log)},JSON.stringify({skill:s.includes('You follow this skill:'),secret:process.argv.includes('--private-word')})+'\\n');console.log('CALL memory_search {"query":"x"}');});`);
    const r = mgRun(dir, ['--provider=cli', `--command=${cmd} --private-word`, '--model=label', '--yes', '--expect-calls=24', '--json']);
    assert.equal(r.code, 0, r.err);
    const summary = JSON.parse(r.out);
    assert.equal(summary.with.total, 12);
    assert.equal(summary.with.errors + summary.without.errors, 0);
    const asked = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(asked.length, 24);
    assert.equal(asked.filter((a) => a.skill).length, 12, 'half of the questions carry the skill');
    assert.ok(asked.every((a) => a.secret), 'the program got its own words');
    const report = fs.readFileSync(summary.file, 'utf8');
    const provider = JSON.parse(report).provider;
    assert.deepEqual(provider, { kind: 'cli', model: 'label', host: 'command on this machine', program: path.basename(process.execPath), args: 2 });
    assert.ok(!report.includes('private-word'), 'no word of the command is in the report');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T36c: three failed calls in a row stop the run and nothing counts as a pass', () => {
  const dir = temp();
  try {
    const log = path.join(dir, 'calls');
    const cmd = program(dir, 'bad', `require('fs').appendFileSync(${q(log)},'x');console.error('not logged in');process.exit(1);`);
    const r = mgRun(dir, ['--provider=cli', `--command=${cmd}`, '--yes', '--json']);
    assert.equal(r.code, 0, r.err);
    const summary = JSON.parse(r.out);
    assert.match(summary.aborted, /stopped after 3 calls in a row failed: .*exited with 1: not logged in/);
    assert.equal(fs.readFileSync(log, 'utf8').length, 3, 'exactly three calls were made');
    assert.equal(summary.with.passed + summary.without.passed, 0);
    assert.equal(summary.with.errors + summary.without.errors, 3);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T36c: --timeout limits one call, and the stopped call is an error', () => {
  const dir = temp();
  try {
    const cmd = program(dir, 'sleepy', 'setTimeout(() => console.log("late"), 20000);');
    const r = mgRun(dir, ['--provider=cli', `--command=${cmd}`, '--timeout=1', '--yes', '--json']);
    assert.equal(r.code, 0, r.err);
    assert.match(JSON.parse(r.out).aborted, /no answer within 1 s and was stopped/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
