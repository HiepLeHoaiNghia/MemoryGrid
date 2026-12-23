// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18, threshold T30); living-docs-exempt — see the plan
// `mg setup` runs in the engine (where scripts/mg-cli/mg.mjs is the engine's own entry point); the private repository's `mg` has no such group, so the module is run directly here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chooseHosts, onPath } from '../../scripts/mg-cli/commands/setup.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SETUP = pathToFileURL(path.join(HERE, '..', '..', 'scripts', 'mg-cli', 'commands', 'setup.mjs')).href;
const sha = (p) => (fs.existsSync(p) ? crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') : null);
const tmp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'setup-'));
const SETTINGS = '{\n  "model": "x",\n  "hooks": {"Stop": [{"hooks":[{"type":"command","command":"echo hi"}]}]}\n}\n';

/** A home folder, a notes folder name, a settings file, an agent folder and a `claude` that records what it is asked. */
function world({ withClaude = true } = {}) {
  const dir = tmp();
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const w = { dir, home: path.join(dir, 'home'), vault: path.join(dir, 'notes'), settings: path.join(dir, 'settings.json'), agent: path.join(dir, 'agent'), log: path.join(dir, 'claude.log'), state: path.join(dir, 'claude.state'), bin };
  fs.mkdirSync(w.home);
  fs.writeFileSync(w.settings, SETTINGS);
  if (withClaude) {
    fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\necho "$@" >> "${w.log}"\ncase "$1 $2" in\n  "mcp get") [ -f "${w.state}" ] && exit 0 || exit 1;;\n  "mcp add") if [ -n "$FAKE_CLAUDE_FAIL" ]; then echo "boom" >&2; exit 3; fi; touch "${w.state}"; exit 0;;\n  "mcp remove") rm -f "${w.state}"; exit 0;;\nesac\nexit 0\n`, { mode: 0o755 });
  }
  w.env = (extra = {}) => ({ PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: w.home, ...extra });
  w.run = (args, extra) => {
    const code = `import(${JSON.stringify(SETUP)}).then((m) => { const a = JSON.parse(process.argv[1]); return m.runSetupCommand(a[0], a.slice(1)); }).catch((e) => { console.error('mg: ' + e.message); process.exit(1); });`;
    return spawnSync(process.execPath, ['--input-type=module', '-e', code, JSON.stringify(args)], { env: w.env(extra), encoding: 'utf8' });
  };
  w.calls = () => (fs.existsSync(w.log) ? fs.readFileSync(w.log, 'utf8').trim().split('\n') : []);
  w.clean = () => fs.rmSync(dir, { recursive: true, force: true });
  return w;
}
const common = (w) => ['--host=claude-code', `--vault=${w.vault}`, `--settings=${w.settings}`];
const hasHooks = (file) => { const t = fs.readFileSync(file, 'utf8'); return t.includes('recall-hook.mjs') && t.includes('usage-hook.mjs'); };

test('a preview changes nothing and says what --apply would do', () => {
  const w = world();
  try {
    const before = [sha(w.settings), fs.existsSync(w.vault), fs.existsSync(path.join(w.home, '.config'))];
    const r = w.run(common(w));
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([sha(w.settings), fs.existsSync(w.vault), fs.existsSync(path.join(w.home, '.config'))], before);
    assert.deepEqual(w.calls(), ['mcp get mg-memory'], 'only a question to claude: no add');
    assert.match(r.stdout, /set up for: claude-code/);
    assert.match(r.stdout, /would make the notes folder .*notes and write the vaults file/);
    assert.match(r.stdout, /would connect the memory server to Claude Code/);
    assert.match(r.stdout, /would add the recall hook of claude-code/);
    assert.match(r.stdout, /would add the skill usage log hook of claude-code/);
    assert.match(r.stdout, /would add the progress log hook of claude-code/);
    assert.match(r.stdout, /preview: nothing was changed\. Add --apply to do the 5 step\(s\) marked "would"\./);
  } finally { w.clean(); }
});

test('--apply makes the notes folder, connects the server, adds the hooks; a second run changes nothing', () => {
  const w = world();
  try {
    const r = w.run([...common(w), '--apply']);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(path.join(w.home, '.config', 'memorygrid', 'vaults.yaml')), 'the vaults file');
    assert.ok(fs.existsSync(w.vault), 'the notes folder');
    assert.ok(hasHooks(w.settings), 'the hooks are in the settings file');
    const add = w.calls().find((c) => c.startsWith('mcp add'));
    assert.match(add, /^mcp add --scope user --transport stdio mg-memory -- .+node.* .+serve\.mjs$/);
    assert.match(r.stdout, /5 step\(s\) done\./);
    const state = [sha(w.settings), sha(path.join(w.home, '.config', 'memorygrid', 'vaults.yaml')), w.calls().length];
    const again = w.run([...common(w), '--apply']);
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /nothing to do: it was all in place already\./);
    assert.match(again.stdout, /Claude Code: mg-memory is already connected/);
    assert.deepEqual([sha(w.settings), sha(path.join(w.home, '.config', 'memorygrid', 'vaults.yaml')), w.calls().filter((c) => c.startsWith('mcp add')).length], [state[0], state[1], 1], 'no second add, no change');
  } finally { w.clean(); }
});

test('--remove --apply puts the settings file back byte for byte and removes the server; the notes and the vaults file stay', () => {
  const w = world();
  try {
    w.run([...common(w), '--apply']);
    const notes = path.join(w.vault, 'keep.md');
    fs.writeFileSync(notes, 'my note\n');
    const vaultsFile = path.join(w.home, '.config', 'memorygrid', 'vaults.yaml');
    const vaultsBefore = sha(vaultsFile);
    const preview = w.run(['--remove', '--host=claude-code', `--settings=${w.settings}`]);
    assert.match(preview.stdout, /would remove mg-memory from Claude Code/);
    assert.ok(hasHooks(w.settings), 'a preview of the removal removes nothing');
    const r = w.run(['--remove', '--apply', '--host=claude-code', `--settings=${w.settings}`]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(w.settings, 'utf8'), SETTINGS, 'byte for byte');
    assert.ok(w.calls().includes('mcp remove mg-memory'));
    assert.equal(fs.readFileSync(notes, 'utf8'), 'my note\n');
    assert.equal(sha(vaultsFile), vaultsBefore);
    assert.match(r.stdout, /left as they are \(nothing here deletes notes\)/);
    const again = w.run(['--remove', '--apply', '--host=claude-code', `--settings=${w.settings}`]);
    assert.match(again.stdout, /nothing to do/);
  } finally { w.clean(); }
});

test('a vaults file that exists is kept and --vault is said not to have been used', () => {
  const w = world();
  try {
    fs.mkdirSync(path.join(w.home, '.config', 'memorygrid'), { recursive: true });
    fs.writeFileSync(path.join(w.home, '.config', 'memorygrid', 'vaults.yaml'), `vaults:\n  - name: mine\n    path: ${w.dir}\n    mode: read-write\n`);
    const before = sha(path.join(w.home, '.config', 'memorygrid', 'vaults.yaml'));
    const r = w.run([...common(w), '--apply']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(sha(path.join(w.home, '.config', 'memorygrid', 'vaults.yaml')), before);
    assert.equal(fs.existsSync(w.vault), false);
    assert.match(r.stdout, /notes folder: already set .*; --vault .* was not used, because a vaults file exists/);
    assert.match(r.stdout, /4 step\(s\) done\./);
  } finally { w.clean(); }
});

test('no claude on PATH: with --apply and a named host nothing is changed and one sentence says why; the preview says it too; auto finds no host', () => {
  const w = world({ withClaude: false });
  try {
    const before = [sha(w.settings), fs.existsSync(w.vault)];
    const r = w.run([...common(w), '--apply']);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /`claude` is not on your PATH, so nothing was changed/);
    assert.deepEqual([sha(w.settings), fs.existsSync(w.vault)], before);
    assert.match(w.run(common(w)).stdout, /`claude` is not on your PATH, so Claude Code cannot be connected from here/);
    const auto = w.run([]);
    assert.equal(auto.status, 0, auto.stderr);
    assert.match(auto.stdout, /no agent host found on this machine/);
  } finally { w.clean(); }
});

test('a claude that fails stops the setup with its exit code, and what was done before stays done and is listed', () => {
  const w = world();
  try {
    const r = w.run([...common(w), '--apply'], { FAKE_CLAUDE_FAIL: '1' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /`claude` exited with 3: boom/);
    assert.ok(fs.existsSync(w.vault), 'the notes folder was made before the failing step');
    assert.equal(fs.readFileSync(w.settings, 'utf8'), SETTINGS, 'the hooks come after the connection and were not added');
    const retry = w.run([...common(w), '--apply']);
    assert.equal(retry.status, 0, retry.stderr);
    assert.ok(hasHooks(w.settings));
  } finally { w.clean(); }
});

test('omp: the hooks are added in its folder and the line to type inside omp is printed, because there is no command to run', () => {
  const w = world();
  try {
    const args = ['--host=omp', `--vault=${w.vault}`, `--agent-dir=${w.agent}`];
    const r = w.run([...args, '--apply']);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(fs.readdirSync(path.join(w.agent, 'hooks', 'pre')).sort(), ['memorygrid-progress.js', 'memorygrid-recall.js', 'memorygrid-skill-usage.js']);
    assert.match(r.stdout, /omp: \/mcp add mg-memory -- .*serve\.mjs {3}<- type this inside omp/);
    assert.equal(w.calls().length, 0, 'claude was not asked anything');
    const off = w.run(['--remove', '--apply', '--host=omp', `--agent-dir=${w.agent}`]);
    assert.equal(off.status, 0, off.stderr);
    assert.deepEqual(fs.existsSync(path.join(w.agent, 'hooks', 'pre')) ? fs.readdirSync(path.join(w.agent, 'hooks', 'pre')) : [], []);
  } finally { w.clean(); }
});

test('hosts: auto is the hosts found on PATH, all is both, a wrong name is refused; --vault with --remove is refused; --json is parseable', () => {
  const w = world();
  try {
    assert.deepEqual(chooseHosts('auto', w.env()), ['claude-code']);
    assert.deepEqual(chooseHosts(undefined, { PATH: '/nonexistent' }), []);
    assert.deepEqual(chooseHosts('all', {}), ['claude-code', 'omp']);
    assert.throws(() => chooseHosts('cursor', {}), /--host must be one of: claude-code, omp, all, auto \(not "cursor"\)/);
    assert.equal(onPath('claude', w.env()), true);
    assert.equal(onPath('claude', { PATH: '/nonexistent' }), false);
    assert.match(w.run(['--remove', '--vault=/x', '--host=claude-code']).stderr, /belong to the first run, not to --remove/);
    const j = JSON.parse(w.run([...common(w), '--json']).stdout);
    assert.equal(j.apply, false);
    assert.deepEqual(j.hosts, ['claude-code']);
    assert.equal(j.steps.filter((s) => s.do).length, 5);
  } finally { w.clean(); }
});

test('the real Claude Code settings file is never touched by these runs', () => {
  const real = path.join(os.homedir(), '.claude', 'settings.json');
  const before = sha(real);
  const w = world();
  try {
    w.run([...common(w), '--apply']);
    w.run(['--remove', '--apply', '--host=claude-code', `--settings=${w.settings}`]);
    assert.equal(sha(real), before);
  } finally { w.clean(); }
});

// plan-exempt — plans/261223-public-pm-ready/plan.md (Phase 4)
test('--light connects with the short tool list and leaves the usage log out; --agent-write turns the switch on only with --apply', () => {
  const w = world();
  try {
    w.run([...common(w), '--apply']);
    assert.ok(fs.readFileSync(w.settings, 'utf8').includes('usage-hook.mjs'), 'a normal setup first');
    fs.rmSync(w.state); // not connected any more, so the second run connects again; the hooks of the first run are still there
    fs.rmSync(w.log);
    const flag = path.join(w.home, '.config', 'memorygrid', 'agent-write');
    const args = [...common(w), '--light', '--agent-write'];
    w.run(args);
    assert.equal(fs.existsSync(flag), false, 'a preview does not let agents write');
    const r = w.run([...args, '--apply']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(w.calls().find((c) => c.startsWith('mcp add')), /serve\.mjs --tools light$/);
    assert.ok(!fs.readFileSync(w.settings, 'utf8').includes('usage-hook.mjs'));
    assert.ok(fs.readFileSync(w.settings, 'utf8').includes('progress-hook.mjs'));
    assert.equal(fs.readFileSync(flag, 'utf8').trim(), 'on');
  } finally { w.clean(); }
});

test('a file on PATH that is not executable is not a command; with no --vault the notes folder is memorygrid-notes in the home folder', () => {
  const w = world({ withClaude: false });
  try {
    fs.writeFileSync(path.join(w.bin, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o644 });
    assert.equal(onPath('claude', w.env()), false, 'a plain file is not a command');
    fs.chmodSync(path.join(w.bin, 'claude'), 0o755);
    assert.equal(onPath('claude', w.env()), true);
    const r = w.run(['--host=omp', `--agent-dir=${w.agent}`]);
    assert.match(r.stdout, new RegExp(`make the notes folder ${w.home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/memorygrid-notes and write the vaults file`));
  } finally { w.clean(); }
});
