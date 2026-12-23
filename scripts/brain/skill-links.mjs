// plan-exempt — plans/261223-public-pm-ready/plan.md (Phase 2, approved: APPROVE: build 261223-public-pm-ready). living-docs-exempt — behaviour is in scripts/brain/FORMAT.md.
//
// Puts the skills of the features that are on where an agent looks for skills, as symbolic links (no second copy on the disk), and takes them out again.
//   - `<home>/.config/memorygrid/skill-links.json` records every link made here. Only a link that is in the record AND still points where the record says is ever changed or removed.
//   - A folder, a file or a link of somebody else with the same name stays as it is and is reported.
//   - It never makes the folder of an agent that is not installed, and never writes through a skills folder that is itself a link.
// `planSkillLinks` reads only; `applySkillLinks` does the plan.
import fs from 'node:fs';
import path from 'node:path';
import { AGENT_DIRS } from '../agent-config/mount-learned-skills.mjs';
import { configDir, loadCatalog } from './catalog.mjs';
import { resolveBrain } from './resolver.mjs';

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const recordFile = (home) => path.join(configDir(home), 'skill-links.json');

const lstat = (p) => fs.lstatSync(p, { throwIfNoEntry: false });
const isDir = (p) => Boolean(fs.statSync(p, { throwIfNoEntry: false })?.isDirectory());
const targetOf = (link) => path.resolve(path.dirname(link), fs.readlinkSync(link));

function readRecord(home) {
  const file = recordFile(home);
  if (!fs.existsSync(file)) return {};
  const links = JSON.parse(fs.readFileSync(file, 'utf8')).links;
  if (!links || typeof links !== 'object') throw new Error(`${file} does not hold a list of links; it was not touched`);
  return links;
}

/**
 * { sources: Map of skill name -> folder, clashes: [name] } for the skills the features name. An imported feature keeps its files under `files/`. A skill of the engine wins over one of the same name that
 * came with an imported feature, and the name is reported. `skipBase` leaves out the features of a repository that mounts its own skills.
 */
export function skillSources(features, { skipBase = null } = {}) {
  const sources = new Map();
  const clashes = [];
  const imported = (f) => f.scope === 'user';
  for (const f of [...features.filter((x) => !imported(x)), ...features.filter(imported)]) {
    if (skipBase !== null && f.base === skipBase) continue;
    for (const name of f.provides?.skills ?? []) {
      if (!NAME.test(name)) continue;
      const folder = ['.agents/skills', 'files/.agents/skills'].map((rel) => path.join(f.base, rel, name)).find((dir) => fs.existsSync(path.join(dir, 'SKILL.md')));
      if (!folder) continue;
      if (sources.has(name)) clashes.push(name);
      else sources.set(name, folder);
    }
  }
  return { sources, clashes };
}

/** The skills folder of each agent installed under `home`. omp reads `~/.claude/skills` too, so its own folder is used only when there is no Claude folder. */
export function skillFolders(home, { claudeDir = path.join(home, '.claude') } = {}) {
  const out = [];
  for (const [agent, rel] of Object.entries(AGENT_DIRS)) {
    const top = agent === 'claude' ? claudeDir : path.join(home, rel.split('/')[0]);
    if (isDir(top)) out.push({ agent, dir: agent === 'claude' ? path.join(claudeDir, 'skills') : path.join(home, rel) });
  }
  if (!out.some((x) => x.agent === 'claude') && isDir(path.join(home, '.omp'))) out.push({ agent: 'omp', dir: path.join(home, '.omp', 'agent', 'skills') });
  return out.filter(({ dir }) => { const st = lstat(dir); return !st || st.isDirectory(); });
}

/**
 * What has to change so that exactly `sources` is linked: { add: [{ dest, src }], remove: [dest], skipped: [dest], linked: [name], clashes }.
 * Links recorded under a folder that is not looked at now (another CLAUDE_CONFIG_DIR) are left alone. With `grow` false nothing new is linked: taking something off never puts other links in.
 */
export function planSkillLinks({ home, sources, claudeDir, clashes = [], grow = true }) {
  const old = readRecord(home);
  const ours = (dest) => Object.hasOwn(old, dest) && lstat(dest)?.isSymbolicLink() && targetOf(dest) === old[dest];
  const plan = { add: [], remove: [], skipped: [], linked: [], clashes };
  const folders = skillFolders(home, { claudeDir }).map((x) => x.dir);
  const wanted = new Set();
  for (const dir of folders) {
    for (const [name, src] of sources) {
      const dest = path.join(dir, name);
      wanted.add(dest);
      if (!lstat(dest)) {
        if (!grow) continue;
        plan.add.push({ dest, src });
      } else if (!ours(dest)) {
        plan.skipped.push(dest);
        continue;
      } else if (old[dest] !== src) plan.add.push({ dest, src });
      plan.linked.push(name);
    }
  }
  plan.remove = Object.keys(old).filter((dest) => folders.includes(path.dirname(dest)) && !wanted.has(dest) && ours(dest));
  return plan;
}

/** Does the plan. The record is saved after every single link, so a failure half way leaves no link that nobody owns. */
export function applySkillLinks(home, plan) {
  const record = readRecord(home);
  const save = () => {
    const file = recordFile(home);
    if (Object.keys(record).length === 0) return fs.rmSync(file, { force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, `${JSON.stringify({ links: record }, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  };
  for (const dest of plan.remove) {
    fs.unlinkSync(dest);
    delete record[dest];
    save();
  }
  for (const { dest, src } of plan.add) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (lstat(dest)) fs.unlinkSync(dest); // a link of ours that points at an older place: the plan checked it
    fs.symlinkSync(src, dest);
    record[dest] = src;
    save();
  }
}

/** The plan for a machine: the skills of every feature that is on under `state`. A MemoryGrid checkout mounts the skills of its own repository, so those are left to it. */
export function skillPlanFor({ root, home, state, claudeDir, grow = true }) {
  const catalog = loadCatalog({ root, home });
  const brain = resolveBrain({ features: catalog.features, presets: catalog.presets, loaded: state.presets, enable: state.features });
  if (!brain.ok) throw new Error(`the skills were not looked at, because the presets that are loaded do not resolve: ${brain.errors.join('; ')}`);
  const isCheckout = fs.existsSync(path.join(root, 'projects', '00-project-registry.md'));
  return planSkillLinks({ home, claudeDir, grow, ...skillSources(brain.features, { skipBase: isCheckout ? root : null }) });
}
