// plan: plans/ms-261127-extension-redesign/plan.md (Phase 2, approved: APPROVE: build ms-261127-extension-redesign)
// living-docs-exempt — test of scripts/agent-config/mount-learned-skills.mjs.
//
// A skill the agent learned lives in <vault>/skills-learned/<name>/SKILL.md. The installer mounts it by symlink into the personal skill folder of each
// agent, as it already does for the skills of the repository, and removes only the links it made.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { mountLearnedSkills } from '../../scripts/agent-config/mount-learned-skills.mjs';

function setup() {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mount-learned-'));
  const vault = path.join(root, 'vault');
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(vault, 'skills-learned'), { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  for (const a of ['.claude', '.codex', '.qwen']) fs.mkdirSync(path.join(home, a)); // the agents are installed; the mount never creates their folders
  return { root, vault, home, learned: path.join(vault, 'skills-learned') };
}
function learn(learned, name, withSkillFile = true) {
  fs.mkdirSync(path.join(learned, name), { recursive: true });
  if (withSkillFile) fs.writeFileSync(path.join(learned, name, 'SKILL.md'), `---\nname: ${name}\ndescription: test skill ${name}\n---\n# ${name}\n`);
}
const link = (home, agent, name) => path.join(home, `.${agent}`, 'skills', name);
const isLinkTo = (p, target) => fs.lstatSync(p).isSymbolicLink() && path.resolve(path.dirname(p), fs.readlinkSync(p)) === target;

test('each learned skill is mounted as a symlink into the skill folder of every agent', () => {
  const { vault, home, learned } = setup();
  learn(learned, 'markitdown');
  learn(learned, 'yt-dlp');
  const r = mountLearnedSkills({ vault, home, agents: ['claude', 'codex', 'qwen'] });
  for (const agent of ['claude', 'codex', 'qwen']) {
    for (const name of ['markitdown', 'yt-dlp']) assert.ok(isLinkTo(link(home, agent, name), path.join(learned, name)), `${agent}/${name}`);
  }
  assert.equal(r.mounted, 6);
});

test('a folder without SKILL.md and a name that is not a safe skill name are not mounted', () => {
  const { vault, home, learned } = setup();
  learn(learned, 'empty-one', false);
  learn(learned, 'Bad Name');
  learn(learned, 'good');
  mountLearnedSkills({ vault, home, agents: ['claude'] });
  assert.deepEqual(fs.readdirSync(path.join(home, '.claude', 'skills')).sort(), ['good']);
});

test('a second run changes nothing', () => {
  const { vault, home, learned } = setup();
  learn(learned, 'a');
  mountLearnedSkills({ vault, home, agents: ['claude'] });
  const again = mountLearnedSkills({ vault, home, agents: ['claude'] });
  assert.deepEqual([again.mounted, again.pruned], [0, 0]);
});

test('a link whose skill was deleted from the vault, or whose target is gone, is removed; the ones that are still learned stay', () => {
  const { vault, home, learned } = setup();
  learn(learned, 'keep');
  learn(learned, 'drop');
  mountLearnedSkills({ vault, home, agents: ['claude'] });
  fs.rmSync(path.join(learned, 'drop'), { recursive: true });
  const r = mountLearnedSkills({ vault, home, agents: ['claude'] });
  assert.equal(r.pruned, 1);
  assert.ok(isLinkTo(link(home, 'claude', 'keep'), path.join(learned, 'keep')));
  assert.equal(fs.existsSync(link(home, 'claude', 'drop')), false);
  assert.equal(fs.lstatSync(link(home, 'claude', 'keep')).isSymbolicLink(), true);
});

test('negative: a real folder, a link to somewhere else, and a broken link that is not ours are never touched or replaced', () => {
  const { root, vault, home, learned } = setup();
  const skills = path.join(home, '.claude', 'skills');
  fs.mkdirSync(path.join(skills, 'taken'), { recursive: true });
  fs.writeFileSync(path.join(skills, 'taken', 'SKILL.md'), 'mine\n');
  const elsewhere = path.join(root, 'repo-skills', 'other');
  fs.mkdirSync(elsewhere, { recursive: true });
  fs.symlinkSync(elsewhere, path.join(skills, 'other'));
  fs.symlinkSync(path.join(root, 'gone-repo', 'ghost'), path.join(skills, 'ghost'));
  learn(learned, 'taken');
  const r = mountLearnedSkills({ vault, home, agents: ['claude'] });
  assert.equal(fs.readFileSync(path.join(skills, 'taken', 'SKILL.md'), 'utf8'), 'mine\n', 'a real folder must not be replaced');
  assert.equal(fs.lstatSync(path.join(skills, 'taken')).isSymbolicLink(), false);
  assert.ok(isLinkTo(path.join(skills, 'other'), elsewhere), 'a link to another place stays');
  assert.equal(fs.lstatSync(path.join(skills, 'ghost')).isSymbolicLink(), true, 'a broken link that does not point into the vault stays');
  assert.deepEqual(r.collisions, ['claude/taken']);
});

test('no vault folder, or a dry run: nothing is created', () => {
  const { root, home } = setup();
  const noVault = mountLearnedSkills({ vault: path.join(root, 'nowhere'), home, agents: ['claude'] });
  assert.deepEqual([noVault.mounted, noVault.pruned], [0, 0]);
  assert.equal(fs.existsSync(path.join(home, '.claude', 'skills')), false);

  const { vault, home: home2, learned } = setup();
  learn(learned, 'a');
  const dry = mountLearnedSkills({ vault, home: home2, agents: ['claude'], dryRun: true });
  assert.equal(dry.mounted, 1);
  assert.equal(fs.existsSync(path.join(home2, '.claude', 'skills')), false);
});

test('the command line mounts into the home the installer names (MEMORYGRID_AGENT_CONFIG_HOME), not into HOME', () => {
  const { root, vault, home, learned } = setup();
  learn(learned, 'a');
  const decoy = path.join(root, 'decoy-home'); // HOME points here, so a wrong choice can never reach the real home folder
  fs.mkdirSync(decoy);
  const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'agent-config', 'mount-learned-skills.mjs');
  const env = { ...process.env, HOME: decoy, MEMORYGRID_AGENT_CONFIG_HOME: home };
  delete env.AGENT_HOME;
  const r = spawnSync('node', [script, `--vault=${vault}`, '--agents=claude'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(isLinkTo(link(home, 'claude', 'a'), path.join(learned, 'a')), 'the link must be in the named home');
  assert.equal(fs.existsSync(path.join(decoy, '.claude')), false, 'nothing may be written under HOME when the installer names another home');
});

test('the command line works when the script is reached through a symlinked folder (as /tmp is on macOS)', () => {
  const { root, vault, home, learned } = setup();
  learn(learned, 'a');
  const real = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'agent-config');
  const alias = path.join(root, 'alias');
  fs.symlinkSync(real, alias);
  const env = { ...process.env, MEMORYGRID_AGENT_CONFIG_HOME: home };
  const r = spawnSync('node', [path.join(alias, 'mount-learned-skills.mjs'), `--vault=${vault}`, '--agents=claude'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(isLinkTo(link(home, 'claude', 'a'), path.join(learned, 'a')), 'the script must run, not exit silently');
});

test('both home variables set: the one the installer names wins', () => {
  const { root, vault, home, learned } = setup();
  learn(learned, 'a');
  const stale = path.join(root, 'stale-home');
  fs.mkdirSync(path.join(stale, '.claude'), { recursive: true });
  const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'agent-config', 'mount-learned-skills.mjs');
  const env = { ...process.env, HOME: stale, AGENT_HOME: stale, MEMORYGRID_AGENT_CONFIG_HOME: home };
  const r = spawnSync('node', [script, `--vault=${vault}`, '--agents=claude'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(isLinkTo(link(home, 'claude', 'a'), path.join(learned, 'a')));
  assert.equal(fs.existsSync(path.join(stale, '.claude', 'skills')), false);
});

test('a symlinked skills-learned folder and a symlinked skill folder are mounted; a refused name is said, not dropped silently', () => {
  const { root, vault, home } = setup();
  const synced = path.join(root, 'synced');
  fs.rmSync(path.join(vault, 'skills-learned'), { recursive: true });
  fs.mkdirSync(path.join(synced, 'a'), { recursive: true });
  fs.writeFileSync(path.join(synced, 'a', 'SKILL.md'), '---\nname: a\ndescription: x\n---\n');
  fs.mkdirSync(path.join(synced, 'Bad Name'), { recursive: true });
  fs.writeFileSync(path.join(synced, 'Bad Name', 'SKILL.md'), 'x');
  fs.symlinkSync(synced, path.join(vault, 'skills-learned'));
  const lines = [];
  const r = mountLearnedSkills({ vault, home, agents: ['claude'], log: (m) => lines.push(m) });
  assert.equal(r.mounted, 1);
  assert.ok(lines.some((l) => /Bad Name/.test(l) && /SKIP/.test(l)), lines.join('\n'));
});

test('the vault reached through an alias and through its real path gives the same links', () => {
  const { root, vault, home, learned } = setup();
  learn(learned, 'a');
  const alias = path.join(root, 'vault-alias');
  fs.symlinkSync(vault, alias);
  mountLearnedSkills({ vault: alias, home, agents: ['claude'] });
  const again = mountLearnedSkills({ vault, home, agents: ['claude'] });
  assert.deepEqual([again.mounted, again.pruned, again.collisions.length], [0, 0, 0]);
});

test('negative: a link to the whole skills-learned folder, or to something deeper, is not a skill link and is not removed', () => {
  const { vault, home, learned } = setup();
  learn(learned, 'a');
  const skills = path.join(home, '.claude', 'skills');
  fs.mkdirSync(skills, { recursive: true });
  fs.symlinkSync(learned, path.join(skills, 'mine'));
  fs.symlinkSync(path.join(learned, 'a', 'SKILL.md'), path.join(skills, 'file-link'));
  mountLearnedSkills({ vault, home, agents: ['claude'] });
  assert.equal(fs.lstatSync(path.join(skills, 'mine')).isSymbolicLink(), true);
  assert.equal(fs.lstatSync(path.join(skills, 'file-link')).isSymbolicLink(), true);
});

test('negative: a skill folder that is itself a symlink to somewhere else is left alone and never written through', () => {
  const { root, vault, home, learned } = setup();
  learn(learned, 'a');
  const elsewhere = path.join(root, 'repo-skills');
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(home, '.claude', 'skills'));
  const lines = [];
  mountLearnedSkills({ vault, home, agents: ['claude'], log: (m) => lines.push(m) });
  assert.deepEqual(fs.readdirSync(elsewhere), [], 'nothing may be written through the link');
  assert.ok(lines.some((l) => /claude/.test(l) && /SKIP/.test(l)), lines.join('\n'));
});

test('an agent that is not installed (no ~/.codex) gets no folder', () => {
  const { vault, home, learned } = setup();
  learn(learned, 'a');
  fs.rmSync(path.join(home, '.codex'), { recursive: true });
  mountLearnedSkills({ vault, home, agents: ['claude', 'codex'] });
  assert.equal(fs.existsSync(path.join(home, '.codex')), false);
  assert.ok(isLinkTo(link(home, 'claude', 'a'), path.join(learned, 'a')));
});

test('when the whole skills-learned folder is gone, the links that pointed into it are still removed', () => {
  const { vault, home, learned } = setup();
  learn(learned, 'a');
  mountLearnedSkills({ vault, home, agents: ['claude'] });
  fs.rmSync(learned, { recursive: true });
  const r = mountLearnedSkills({ vault, home, agents: ['claude'] });
  assert.equal(r.pruned, 1);
  assert.equal(fs.existsSync(link(home, 'claude', 'a')), false);
});

test('a learned skill takes the place of a shipped sample of the same name (a link into .agents/skills), nothing else', () => {
  const { root, vault, home, learned } = setup();
  learn(learned, 'rtk');
  learn(learned, 'taken');
  const sample = path.join(root, 'repo', '.agents', 'skills', 'rtk');
  fs.mkdirSync(sample, { recursive: true });
  const skills = path.join(home, '.claude', 'skills');
  fs.mkdirSync(skills, { recursive: true });
  fs.symlinkSync(sample, path.join(skills, 'rtk'));
  const other = path.join(root, 'elsewhere', 'taken');
  fs.mkdirSync(other, { recursive: true });
  fs.symlinkSync(other, path.join(skills, 'taken'));
  const r = mountLearnedSkills({ vault, home, agents: ['claude'] });
  assert.ok(isLinkTo(path.join(skills, 'rtk'), path.join(learned, 'rtk')), 'the learned copy wins over the sample');
  assert.ok(isLinkTo(path.join(skills, 'taken'), other), 'a link to some other place is still left alone');
  assert.deepEqual(r.collisions, ['claude/taken']);
});

// plan: plans/ms-261128-mount-gemini/plan.md (approved by the owner's answer of 2026-11-28: mount into both folders)
// Antigravity (App, CLI, IDE) reads ~/.gemini/config/skills; Gemini CLI and Antigravity CLI read ~/.gemini/skills (official docs, read 2026-11-28).
test('Gemini and Antigravity: a learned skill is linked into ~/.gemini/skills and ~/.gemini/config/skills when ~/.gemini exists', () => {
  const { home, vault, learned } = setup();
  fs.mkdirSync(path.join(home, '.gemini'));
  learn(learned, 'a');
  const r = mountLearnedSkills({ vault, home, agents: ['gemini', 'antigravity'] });
  assert.equal(r.mounted, 2);
  assert.ok(isLinkTo(path.join(home, '.gemini', 'skills', 'a'), path.join(learned, 'a')));
  assert.ok(isLinkTo(path.join(home, '.gemini', 'config', 'skills', 'a'), path.join(learned, 'a')));
  fs.rmSync(path.join(learned, 'a'), { recursive: true });
  const again = mountLearnedSkills({ vault, home, agents: ['gemini', 'antigravity'] });
  assert.equal(again.pruned, 2, 'the links of a skill that is gone are removed from both folders');
});

test('negative: without ~/.gemini nothing is created for Gemini or Antigravity; the default agent list includes both', () => {
  const { home, vault, learned } = setup();
  learn(learned, 'a');
  const r = mountLearnedSkills({ vault, home }); // default agents
  assert.equal(fs.existsSync(path.join(home, '.gemini')), false);
  assert.equal(r.mounted, 3, 'claude, codex and qwen only');
  fs.mkdirSync(path.join(home, '.gemini'));
  assert.equal(mountLearnedSkills({ vault, home }).mounted, 2, 'now Gemini and Antigravity too');
});

test('negative: a real folder or another link already named like the skill in ~/.gemini/skills is left alone', () => {
  const { home, vault, learned } = setup();
  fs.mkdirSync(path.join(home, '.gemini', 'skills', 'a'), { recursive: true });
  fs.writeFileSync(path.join(home, '.gemini', 'skills', 'a', 'SKILL.md'), 'mine\n');
  learn(learned, 'a');
  const r = mountLearnedSkills({ vault, home, agents: ['gemini'] });
  assert.equal(fs.readFileSync(path.join(home, '.gemini', 'skills', 'a', 'SKILL.md'), 'utf8'), 'mine\n');
  assert.deepEqual(r.collisions, ['gemini/a']);
});
