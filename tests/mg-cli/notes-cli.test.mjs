// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C6 and D1): the command door of the notes core, and the engine's own `mg` entry point.
// living-docs-exempt — test of scripts/mg-cli, no docs/features doc tracks it.
//
// The first part runs in the private repository and in the engine: it calls the engine's `mg knowledge` (shipped as scripts/mg-cli/commands/knowledge.mjs in the engine;
// the private repository keeps a larger one there, so it is read from scripts/engine-export/engine-release/ here). The second part runs only in the engine, where mg.mjs
// and registry.mjs are the engine's own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { MG_ROOT } from '../_root.mjs';

const RELEASE = path.join(MG_ROOT, 'scripts', 'engine-export', 'engine-release');
const IN_ENGINE = !fs.existsSync(path.join(RELEASE, 'mg.mjs'));
const KNOWLEDGE = IN_ENGINE ? path.join(MG_ROOT, 'scripts', 'mg-cli', 'commands', 'knowledge.mjs') : path.join(RELEASE, 'knowledge-command.mjs');
const MG = path.join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');

const tmp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-notes-cli-'));
const env = (root) => ({ ...process.env, MG_INSTALL_ROOT_OVERRIDE: root, POLICY_AUDIT_LOG: path.join(root, 'audit.jsonl') });
/** Runs `mg knowledge <args>` through the engine's command module, the way mg.mjs calls it. */
const knowledge = (root, ...args) => {
  const code = `import(${JSON.stringify(pathToFileURL(KNOWLEDGE).href)}).then((m) => m.runKnowledgeCommand(process.argv[1], process.argv.slice(2))).catch((e) => { console.error('mg: ' + e.message); process.exit(1); });`;
  const r = spawnSync(process.execPath, ['--no-warnings', '-e', code, ...args], { env: env(root), encoding: 'utf8', timeout: 20_000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

test('create, then verify fails on the empty lead, then passes once the summary is in; the stale list is empty for a note made today', () => {
  const root = tmp();
  try {
    const made = knowledge(root, 'create', 'tools', 'zebra');
    assert.equal(made.code, 0, made.out);
    const file = path.join(root, 'knowledge', 'tools', 'zebra.md');
    assert.ok(fs.existsSync(file));
    assert.match(made.out, /created: .*zebra\.md/);
    const fail = knowledge(root, 'verify', 'knowledge/tools/zebra.md');
    assert.equal(fail.code, 1);
    assert.match(fail.out, /FAIL: knowledge\/tools\/zebra\.md[\s\S]*lead summary/);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/<!-- One or two sentences[^>]*-->/, 'How the zebra service is deployed.'));
    const pass = knowledge(root, 'verify', file); // an absolute path, as create printed it
    assert.equal(pass.code, 0, pass.out);
    assert.match(pass.out, /PASS: knowledge\/tools\/zebra\.md/);
    assert.match(knowledge(root, 'stale', '--days=0').out, /stale 0 \(older than 0 days\) · missing or invalid last_updated 0 · checked 1/);
    assert.equal(fs.readdirSync(path.join(root, 'knowledge', 'tools')).join(), 'zebra.md', 'verify wrote no report file next to the note');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the command refuses what the core refuses, with the reason: a name that leaves the folder, a second create, a missing argument, an unknown subcommand', () => {
  const root = tmp();
  try {
    assert.match(knowledge(root, 'create', '../x', 'y').out, /category "\.\." is not allowed/);
    knowledge(root, 'create', 'a', 'b');
    assert.match(knowledge(root, 'create', 'a', 'b').out, /already exists/);
    assert.match(knowledge(root, 'create', 'only-one').out, /usage:/);
    const unknown = knowledge(root, 'frobnicate');
    assert.equal(unknown.code, 1);
    assert.match(unknown.out, /unknown "mg knowledge" subcommand: frobnicate/);
    assert.deepEqual(fs.readdirSync(root).filter((f) => !['knowledge', 'audit.jsonl', 'logs'].includes(f)), []);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---- the engine's own entry point (engine only) ---------------------------------------------------------------------------

const engineOnly = { skip: IN_ENGINE ? false : 'in the private repository mg.mjs and registry.mjs are the full ones; the engine ships its own from scripts/engine-export/engine-release/' };
const mg = (...args) => {
  const r = spawnSync(process.execPath, ['--no-warnings', MG, ...args], { encoding: 'utf8', timeout: 20_000, env: process.env });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

test('mg with no arguments lists the three groups and nothing else; help exits 0', engineOnly, () => {
  const bare = mg();
  assert.equal(bare.code, 1);
  for (const g of ['memory', 'knowledge', 'learned']) assert.match(bare.out, new RegExp(`^ {2}${g} `, 'm'), g);
  assert.doesNotMatch(bare.out, /\b(plan|doc|loop|gateway|mg-lock)\b/);
  assert.equal(mg('help').code, 0);
  assert.equal(mg('--help').code, 0);
});

test('mg <group> with no subcommand prints that group\'s usage and no other group\'s; --help does the same and exits 0', engineOnly, () => {
  const memory = mg('memory');
  assert.equal(memory.code, 1);
  assert.match(memory.out, /mg memory status/);
  assert.match(memory.out, /mg memory connect/);
  assert.doesNotMatch(memory.out, /mg learned|mg knowledge/);
  const learned = mg('learned', '--help');
  assert.equal(learned.code, 0);
  assert.match(learned.out, /mg learned add <domain>/);
  assert.doesNotMatch(learned.out, /mg memory|mg knowledge/);
  const unknown = mg('plan', 'add');
  assert.equal(unknown.code, 1);
  assert.match(unknown.out, /unknown command group: plan/);
});

test('mg knowledge and mg learned work end to end through the entry point against a scratch notes folder', engineOnly, () => {
  const root = tmp();
  try {
    const run = (...args) => { const r = spawnSync(process.execPath, ['--no-warnings', MG, ...args], { encoding: 'utf8', env: env(root) }); return { code: r.status, out: `${r.stdout}${r.stderr}` }; };
    assert.equal(run('knowledge', 'create', 'ops', 'rotate', '--summary=Rotate the credentials every ninety days.').code, 0);
    assert.equal(run('knowledge', 'verify', 'knowledge/ops/rotate.md').code, 0);
    const lesson = run('learned', 'add', 'ops', 'rotate on a schedule', '--condition=the credentials expire without a warning', '--source=chat', '--verify=check the date');
    assert.equal(lesson.code, 0, lesson.out);
    assert.match(fs.readFileSync(path.join(root, 'learning', 'learned.md'), 'utf8'), /\| ops \| rotate on a schedule \| Condition: the credentials expire/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
