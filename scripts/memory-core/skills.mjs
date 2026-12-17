// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 10, threshold T14). living-docs-exempt — see the plan.
//
// `mg memory skills`: which skills a person has. Two kinds, kept apart: the skills that ship with the engine (`<engine>/.agents/skills/*/SKILL.md`) and the skills an
// agent learned for this person (`<vault>/skills-learned/*/SKILL.md`, written by the learn-tool skill). For a learned skill the freshness is the one `scan-stale-skills`
// computes. Listing is instant and offline; the freshness probes (a `--version` of a command, `git ls-remote`, a page hash) run only when asked (`--check`), because they
// need the network and run commands the skills name.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSkill, specProblems, conventionProblems, contentProblems, staleness, defaultProbe } from '../agent-config/scan-stale-skills.mjs';
import { resolveLearnedVault } from '../agent-config/learned-vault.mjs';

const ENGINE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const UNCHECKED = 'not checked';

const dirs = (parent) => {
  try {
    return fs.readdirSync(parent, { withFileTypes: true }).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name).sort();
  } catch {
    return [];
  }
};

/** The case file of a skill, as counts: how many cases and how many of them are negative. */
function casesOf(folder) {
  const file = path.join(folder, 'cases.jsonl');
  if (!fs.existsSync(file)) return null;
  const rows = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
  return { total: rows.length, negative: rows.filter((r) => r.kind === 'negative').length };
}

/** The skills that ship with the engine. */
export function bundledSkills(root = ENGINE_ROOT) {
  const base = path.join(root, '.agents', 'skills');
  return dirs(base).flatMap((folder) => {
    const file = path.join(base, folder, 'SKILL.md');
    if (!fs.existsSync(file)) return [];
    const s = parseSkill(fs.readFileSync(file, 'utf8'));
    return [{ name: typeof s.name === 'string' ? s.name : folder, folder, description: typeof s.description === 'string' ? s.description : '', cases: casesOf(path.join(base, folder)), ...(s.error ? { problem: s.error } : {}) }];
  });
}

/** The skills learned for this person with the freshness of each. `probe` is a test seam; without `check` no probe runs and a probed kind says "not checked". */
export async function learnedSkills(vault, { check = false, probe = defaultProbe } = {}) {
  const dir = vault && path.join(vault, 'skills-learned');
  if (!dir || !fs.existsSync(dir)) return { folder: dir ?? null, skills: [] };
  const run = check ? probe : () => { throw new Error(UNCHECKED); };
  const skills = [];
  for (const folder of dirs(dir)) {
    const file = path.join(dir, folder, 'SKILL.md');
    if (!fs.existsSync(file)) { skills.push({ name: folder, status: 'invalid', problems: ['no SKILL.md'] }); continue; }
    const text = fs.readFileSync(file, 'utf8');
    const s = parseSkill(text);
    const problems = [...specProblems(folder, s), ...conventionProblems(s), ...contentProblems(text)];
    const description = typeof s.description === 'string' ? s.description : '';
    if (problems.length) { skills.push({ name: folder, description, status: 'invalid', problems }); continue; }
    const fresh = await staleness(s, run);
    skills.push({ name: folder, description, ...(fresh.status === 'error' && fresh.detail === UNCHECKED ? { status: 'unchecked', detail: 'press "check freshness" to compare it with its source' } : fresh) });
  }
  return { folder: dir, skills };
}

/** Where an agent host keeps the skills it installed on the machine: the host name and the folder under the home. */
const HOST_FOLDERS = [['claude', '.claude/skills'], ['codex', '.codex/skills'], ['agents', '.agents/skills']];

/**
 * The skills installed on this machine by an agent host and not stored anywhere the engine controls: in a host folder, with a SKILL.md (a folder or a link to one), and neither
 * shipped with the engine nor already in the vault's `skills-learned`. One entry per name, with the hosts that have it. Without `home` nothing is scanned (the tests stay hermetic).
 * plan-exempt — plans/261217-skills-everywhere/plan.md (Phase 1, T1).
 */
export function installedSkills({ home, root = ENGINE_ROOT, vault = null } = {}) {
  if (!home) return [];
  const known = new Set([...bundledSkills(root).flatMap((b) => [b.folder, b.name]), ...(vault ? dirs(path.join(vault, 'skills-learned')) : [])]);
  const byName = new Map();
  for (const [host, rel] of HOST_FOLDERS) {
    const base = path.join(home, rel);
    for (const folder of dirs(base)) {
      if (folder.startsWith('.') || folder.startsWith('_') || known.has(folder)) continue;
      const file = path.join(base, folder, 'SKILL.md');
      if (!fs.existsSync(file)) continue;
      const entry = byName.get(folder) ?? { name: folder, hosts: [], folder: path.join(base, folder), description: '' };
      entry.hosts.push(host);
      if (!entry.description) { const s = parseSkill(fs.readFileSync(file, 'utf8')); entry.description = typeof s.description === 'string' ? s.description : ''; }
      byName.set(folder, entry);
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Everything the Skills tab shows. `home` turns on the scan of the host folders. */
export async function listSkills({ root = ENGINE_ROOT, vault = resolveLearnedVault({}), check = false, probe, home } = {}) {
  const learned = await learnedSkills(vault, { check, probe });
  return { checked: check, bundled: bundledSkills(root), learned_folder: learned.folder, learned: learned.skills, installed: installedSkills({ home, root, vault }) };
}

/** The list as a person reads it. */
export function skillsLines(r) {
  const out = [`shipped with the engine (${r.bundled.length}):`];
  for (const b of r.bundled) out.push(`  ${b.name}${b.cases ? `  (${b.cases.total} cases, ${b.cases.negative} negative)` : ''}${b.problem ? `  PROBLEM: ${b.problem}` : ''}`);
  out.push('', r.learned_folder && fs.existsSync(r.learned_folder) ? `learned for you (${r.learned.length}), freshness ${r.checked ? 'checked against the sources' : 'not checked: add --check'}:` : 'learned for you: none yet (an agent writes them to <your vault>/skills-learned/ when you ask it to learn a tool)');
  for (const l of r.learned) out.push(`  ${l.status.padEnd(9)} ${l.name}${l.detail ? `  ${l.detail}` : ''}${l.problems ? `\n            - ${l.problems.join('\n            - ')}` : ''}`);
  if (r.installed?.length) {
    out.push('', `installed on this machine and not stored (${r.installed.length}): keep them in your vault with  mg skill keep <name> --apply  (preview: mg skill keep)`);
    for (const s of r.installed) out.push(`  ${s.name}  (${s.hosts.join(', ')})`);
  } // plan-exempt — plans/261217-skills-everywhere/plan.md (Phase 1, T2): the installed section of the list
  return out;
}
