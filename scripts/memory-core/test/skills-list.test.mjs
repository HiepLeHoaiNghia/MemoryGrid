// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 10, threshold T14). living-docs-exempt — see the plan.
// Runs in the private repository and in the engine: skills.mjs is the same file in both.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { bundledSkills, learnedSkills, listSkills, skillsLines } from '../skills.mjs';
import { MG_ROOT } from '../../../tests/_root.mjs';

const MG = path.join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');
const temp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-skills-'));
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const skill = (name, description, metadata) => `---\nname: ${name}\ndescription: ${description}\n${metadata ? `metadata:\n${Object.entries(metadata).map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n` : ''}---\n\n# ${name}\n\nBody.\n`;

/** An engine folder with the five skills it ships, and a folder that is not a skill. */
function engineRoot() {
  const root = temp();
  const base = path.join(root, '.agents', 'skills');
  for (const [folder, name] of [['ext-learn-tool', 'learn-tool'], ['util-vault-advisor', 'vault-advisor'], ['util-memory-recall', 'memory-recall'], ['util-memory-capture', 'memory-capture'], ['util-memory-facts', 'memory-facts']]) {
    write(path.join(base, folder, 'SKILL.md'), skill(name, `Use when something about ${name} comes up.`));
  }
  write(path.join(base, 'util-memory-recall', 'cases.jsonl'), ['{"id":"a","kind":"positive"}', '{"id":"b","kind":"negative"}', '{"id":"c","kind":"negative"}'].join('\n') + '\n');
  write(path.join(base, '_shared', 'notes.md'), 'not a skill');
  return root;
}

/** A vault with six learned skills: fresh, stale, manual, unpinned and two that are invalid. */
function vaultWithLearned() {
  const vault = temp();
  const dir = path.join(vault, 'skills-learned');
  write(path.join(dir, 'fresh-cli', 'SKILL.md'), skill('fresh-cli', 'How to use the fresh tool.', { source_kind: 'cli', binary: 'fresh', pinned: '1.2.3', proof: 'ran' }));
  write(path.join(dir, 'old-cli', 'SKILL.md'), skill('old-cli', 'How to use the old tool.', { source_kind: 'cli', binary: 'old', pinned: '1.0.0', proof: 'ran' }));
  write(path.join(dir, 'some-mcp', 'SKILL.md'), skill('some-mcp', 'How to use a server.', { source_kind: 'mcp', proof: 'read-only' }));
  write(path.join(dir, 'plain', 'SKILL.md'), skill('plain', 'Learned with no pin.'));
  write(path.join(dir, 'wrong-name', 'SKILL.md'), skill('another-name', 'Folder and name differ.'));
  // Built at run time so the file holds no key-shaped text itself.
  write(path.join(dir, 'leaky', 'SKILL.md'), skill('leaky', 'Holds a key.') + `token: ${'ghp'}_${'abcdefghijklmnopqrstuvwxyz0123456789'}\n`);
  return vault;
}

test('T14: the engine lists exactly the five skills it ships, with their case counts, and ignores a folder that is not a skill', () => {
  const root = engineRoot();
  try {
    const list = bundledSkills(root);
    assert.deepEqual(list.map((s) => s.name), ['learn-tool', 'memory-capture', 'memory-facts', 'memory-recall', 'vault-advisor']);
    assert.deepEqual(list.find((s) => s.name === 'memory-recall').cases, { total: 3, negative: 2 });
    assert.equal(list.find((s) => s.name === 'learn-tool').cases, null, 'a skill with no case file says so');
    assert.ok(list.every((s) => s.description.startsWith('Use when')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('T14: in this repository the five skills the engine ships are all there under their names', () => {
  const names = bundledSkills(MG_ROOT).map((s) => s.name);
  for (const n of ['learn-tool', 'vault-advisor', 'memory-recall', 'memory-capture', 'memory-facts']) assert.ok(names.includes(n), n);
});

test('T14: learned skills are listed with the freshness scan-stale-skills computes: fresh, stale, manual, unpinned, invalid with the reasons', async () => {
  const vault = vaultWithLearned();
  try {
    const probed = [];
    const probe = async (kind, s) => { probed.push(s.name); return s.name === 'fresh-cli' ? 'fresh 1.2.3 (build 9)' : 'old 2.0.0'; };
    const { folder, skills } = await learnedSkills(vault, { check: true, probe });
    assert.equal(folder, path.join(vault, 'skills-learned'));
    const by = Object.fromEntries(skills.map((s) => [s.name, s]));
    assert.equal(by['fresh-cli'].status, 'fresh');
    assert.equal(by['old-cli'].status, 'stale');
    assert.match(by['old-cli'].detail, /pinned 1\.0\.0, now old 2\.0\.0/);
    assert.equal(by['some-mcp'].status, 'manual');
    assert.equal(by.plain.status, 'unpinned');
    assert.equal(by['wrong-name'].status, 'invalid');
    assert.match(by['wrong-name'].problems.join(' '), /must equal the folder name/);
    assert.equal(by.leaky.status, 'invalid');
    assert.match(by.leaky.problems.join(' '), /secret/);
    assert.deepEqual(probed.sort(), ['fresh-cli', 'old-cli'], 'only the two probeable skills were probed');
    assert.equal(skills.length, 6);
  } finally { fs.rmSync(vault, { recursive: true, force: true }); }
});

test('T14: without the check no probe runs and the probeable skills say "unchecked"; the rest is computed offline', async () => {
  const vault = vaultWithLearned();
  try {
    let calls = 0;
    const { skills } = await learnedSkills(vault, { check: false, probe: async () => { calls++; return '9.9.9'; } });
    assert.equal(calls, 0, 'listing never asks the network or runs a command');
    const by = Object.fromEntries(skills.map((s) => [s.name, s.status]));
    assert.deepEqual(by, { 'fresh-cli': 'unchecked', leaky: 'invalid', 'old-cli': 'unchecked', plain: 'unpinned', 'some-mcp': 'manual', 'wrong-name': 'invalid' });
  } finally { fs.rmSync(vault, { recursive: true, force: true }); }
});

test('T14: a vault with no learned skills is an empty list with a clear sentence, not an error; so is no vault at all', async () => {
  const root = engineRoot();
  const vault = temp();
  try {
    const r = await listSkills({ root, vault, check: false });
    assert.equal(r.bundled.length, 5);
    assert.deepEqual(r.learned, []);
    assert.match(skillsLines(r).join('\n'), /learned for you: none yet/);
    // `null` is "no vault"; `undefined` would fall back to the vault of the machine that runs the test (the owner's ~/MemoryGrid has learned skills), which is not what this case is about.
    const none = await listSkills({ root, vault: null, check: false });
    assert.deepEqual(none.learned, []);
    assert.equal(none.learned_folder, null);
    fs.mkdirSync(path.join(vault, 'skills-learned'));
    assert.deepEqual((await listSkills({ root, vault, check: false })).learned, [], 'an empty skills-learned folder is the same');
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(vault, { recursive: true, force: true }); }
});

test('mg memory skills reads the vault the engine is set to, lists without a check, and writes nothing', () => {
  const vault = vaultWithLearned();
  const dir = temp();
  try {
    const env = { ...process.env, XDG_CONFIG_HOME: path.join(dir, 'cfg'), MG_MEMORY_VAULT: vault, MG_MEMORY_DATA: path.join(dir, 'data'), MG_MEMORY_EMBED_MODEL: '' };
    delete env.MG_MEMORY_VAULTS_FILE;
    const before = fs.readdirSync(path.join(vault, 'skills-learned')).sort();
    const r = spawnSync(process.execPath, ['--no-warnings', MG, 'memory', 'skills', '--json'], { env, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.checked, false);
    assert.equal(out.learned.length, 6);
    assert.deepEqual(fs.readdirSync(path.join(vault, 'skills-learned')).sort(), before);
    const text = spawnSync(process.execPath, ['--no-warnings', MG, 'memory', 'skills'], { env, encoding: 'utf8', timeout: 60_000 }).stdout;
    assert.match(text, /^shipped with the engine \(\d+\):/m);
    assert.match(text, /unchecked fresh-cli/);
  } finally { fs.rmSync(vault, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true }); }
});
