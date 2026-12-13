// Shared fixture for the mg skill tests (not a test file: the name does not end in .test.mjs).
// plan: plans/issue173-skill-codex-parity
// Every run uses a scratch HOME and a scratch install root (MG_INSTALL_ROOT_OVERRIDE), so the real
// ~/.claude/skills, ~/.codex/skills and skills-registry.yaml are never read or written.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, lstatSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MG = fileURLToPath(new URL('../../scripts/mg-cli/mg.mjs', import.meta.url));

export function withScratch(fn) {
  const installRoot = mkdtempSync(join(tmpdir(), 'mg-skill-root-'));
  const home = mkdtempSync(join(tmpdir(), 'mg-skill-home-'));
  const dirs = {
    installRoot,
    home,
    src: join(installRoot, '.agents', 'skills'),
    claude: join(home, '.claude', 'skills'),
    codex: join(home, '.codex', 'skills'),
    registry: join(installRoot, 'scripts', 'agent-config', 'skills-registry.yaml'),
  };
  mkdirSync(join(installRoot, 'scripts', 'agent-config'), { recursive: true });
  mkdirSync(dirs.src, { recursive: true });
  mkdirSync(dirs.claude, { recursive: true });
  mkdirSync(dirs.codex, { recursive: true });
  try {
    fn(dirs);
  } finally {
    rmSync(installRoot, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}

/** A skill that exists on disk: <src>/<name>/SKILL.md. */
export function makeSkill(dirs, name) {
  mkdirSync(join(dirs.src, name), { recursive: true });
  writeFileSync(join(dirs.src, name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
}

export function mg(args, { installRoot, home }) {
  const r = spawnSync('node', [MG, ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, MG_INSTALL_ROOT_OVERRIDE: installRoot },
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

export const isLink = (p) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

export const exists = (p) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
