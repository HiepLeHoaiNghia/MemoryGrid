#!/usr/bin/env node
// plan-exempt — plans/ms-261127-extension-redesign/plan.md Phase 2, approved: APPROVE: build ms-261127-extension-redesign.
// living-docs-exempt — installer helper, documented in docs/features/extensions/extension-learning/feature.md.
//
// Mount the skills an agent learned (<vault>/skills-learned/<name>/SKILL.md) into the personal skill folder of each agent by symlink, the way
// patch-claude.sh mounts the skills of the repository.
//   - It removes only a link it made: a symlink named like a skill, pointing at <vault>/skills-learned/<same name>, whose skill is gone.
//   - It never replaces a real folder or a link that points somewhere else. The one exception is a link into a repository `.agents/skills/<name>`
//     (a shipped sample): the copy the person learned and approved takes its place, because that copy is the one with their approvals.
//   - It never creates the folder of an agent that is not installed (<home>/.<agent>), and never writes through a skills folder that is a symlink.
//
// Usage: node mount-learned-skills.mjs [--vault=<dir>] [--agents=claude,codex,qwen] [--dry-run]
//   The vault is --vault, else the writable vault of vaults.yaml (the one the memory service uses), else MG_MEMORY_VAULT, else the MemoryGrid folder recorded in <config>/memorygrid/root or ~/MemoryGrid when it has knowledge/ (see learned-vault.mjs; plan-exempt — comment only).
//   The home is MEMORYGRID_AGENT_CONFIG_HOME (the installer's variable), else AGENT_HOME, else the real home.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLearnedVault } from './learned-vault.mjs';

// Gemini CLI and the Antigravity CLI read ~/.gemini/skills; Antigravity (App, CLI, IDE) reads ~/.gemini/config/skills (official docs, 2026-11-28). Both need ~/.gemini.
export const AGENT_DIRS = { claude: '.claude/skills', codex: '.codex/skills', qwen: '.qwen/skills', gemini: '.gemini/skills', antigravity: '.gemini/config/skills' };
const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

const lstat = (p) => {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
};
const stat = (p) => {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
};
const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};

/** The learned skills: one level under skills-learned (a folder, or a link to one) with a SKILL.md and a safe name. A refused entry is said, not dropped. */
function learnedSkills(learnedDir, log) {
  const names = [];
  for (const name of fs.readdirSync(learnedDir).sort()) {
    if (!stat(path.join(learnedDir, name))?.isDirectory()) continue;
    if (!SKILL_NAME.test(name)) {
      log(`SKIP ${name}: the name must be lowercase letters, digits and dashes`);
      continue;
    }
    if (!stat(path.join(learnedDir, name, 'SKILL.md'))?.isFile()) {
      log(`SKIP ${name}: no SKILL.md inside`);
      continue;
    }
    names.push(name);
  }
  return names;
}

const isRepoSkillTarget = (target) => path.basename(path.dirname(target)) === 'skills' && path.basename(path.dirname(path.dirname(target))) === '.agents';
const linkTarget = (dest) => path.resolve(path.dirname(dest), fs.readlinkSync(dest));

/** Run one file operation; a failure is said and counted, the others still run (a concurrent run may have done it first). */
function attempt(result, log, what, fn) {
  try {
    fn();
    return true;
  } catch (e) {
    if (e.code === 'EEXIST' || e.code === 'ENOENT') return false;
    result.errors += 1;
    log(`ERROR ${what}: ${e.code || e.message}`);
    return false;
  }
}

export function mountLearnedSkills({ vault, home = os.homedir(), agents = Object.keys(AGENT_DIRS), dryRun = false, log = () => {} }) {
  const result = { mounted: 0, pruned: 0, collisions: [], errors: 0 };
  if (!vault) return result;
  // The vault is resolved once, so the alias of a folder and its real path give the same links.
  const learnedDir = path.join(real(vault), 'skills-learned');
  const skills = stat(learnedDir)?.isDirectory() ? learnedSkills(learnedDir, log) : [];

  for (const agent of agents) {
    const rel = AGENT_DIRS[agent];
    if (!rel) continue;
    const agentRoot = path.join(home, rel.split('/')[0]); // the agent is installed when its folder (~/.claude, ~/.gemini, ...) exists
    if (!stat(agentRoot)?.isDirectory()) {
      log(`SKIP ${agent}: ${agentRoot} does not exist (agent not installed)`);
      continue;
    }
    const agentDir = path.join(home, rel);
    const dirStat = lstat(agentDir);
    if (dirStat?.isSymbolicLink()) {
      log(`SKIP ${agent}: ${agentDir} is a symlink; learned skills are not written through it`);
      continue;
    }
    if (dirStat && !dirStat.isDirectory()) {
      log(`SKIP ${agent}: ${agentDir} is not a folder`);
      continue;
    }

    // Prune: a link of ours (same name as the skill it points at, directly under skills-learned) whose skill is gone.
    if (dirStat) {
      for (const name of fs.readdirSync(agentDir)) {
        const dest = path.join(agentDir, name);
        if (!lstat(dest)?.isSymbolicLink()) continue;
        const target = linkTarget(dest);
        if (path.dirname(target) !== learnedDir || path.basename(target) !== name) continue;
        if (skills.includes(name) && stat(target)) continue;
        log(`PRUNED ${agent}/${name}`);
        if (!dryRun && attempt(result, log, `unlink ${dest}`, () => fs.unlinkSync(dest))) result.pruned += 1;
        else if (dryRun) result.pruned += 1;
      }
    }

    // Mount.
    for (const name of skills) {
      const dest = path.join(agentDir, name);
      const src = path.join(learnedDir, name);
      const existing = lstat(dest);
      let replaces = false;
      if (existing) {
        if (!existing.isSymbolicLink()) {
          result.collisions.push(`${agent}/${name}`);
          log(`SKIP ${agent}/${name}: a folder is already there`);
          continue;
        }
        const target = linkTarget(dest);
        if (target === src) continue;
        if (!isRepoSkillTarget(target)) {
          result.collisions.push(`${agent}/${name}`);
          log(`SKIP ${agent}/${name}: something else is already there`);
          continue;
        }
        replaces = true;
      }
      log(`${replaces ? 'REPLACED sample with learned' : 'MOUNTED'} ${agent}/${name}`);
      if (dryRun) {
        result.mounted += 1;
        continue;
      }
      if (!dirStat) fs.mkdirSync(agentDir, { recursive: true });
      if (replaces && !attempt(result, log, `unlink ${dest}`, () => fs.unlinkSync(dest))) continue;
      if (attempt(result, log, `link ${dest}`, () => fs.symlinkSync(src, dest))) result.mounted += 1;
    }
  }
  return result;
}

function main(argv) {
  const log = (m) => console.log(`  ${m}`);
  const flag = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const vault = resolveLearnedVault({ flag: flag('vault'), log });
  if (!vault) {
    console.log('  SKIP: no vault (pass --vault=<dir>, set MG_MEMORY_VAULT, give vaults.yaml a read-write vault, or run `mg memory init --into <folder>`); learned skills are not mounted.');
    return;
  }
  const agents = (flag('agents') || Object.keys(AGENT_DIRS).join(',')).split(',').filter(Boolean);
  const home = process.env.MEMORYGRID_AGENT_CONFIG_HOME || process.env.AGENT_HOME || os.homedir();
  const r = mountLearnedSkills({ vault, home, agents, dryRun: argv.includes('--dry-run'), log });
  console.log(`  Learned skills: ${r.mounted} mounted, ${r.pruned} pruned, ${r.collisions.length} skipped (name already taken), ${r.errors} errors.`);
  if (r.errors > 0) process.exitCode = 1;
}

// The script is run directly when its real path is the file Node loaded (argv[1] keeps the symlinks the caller typed; import.meta.url does not).
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
