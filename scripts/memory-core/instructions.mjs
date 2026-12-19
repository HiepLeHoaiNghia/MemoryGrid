// plan-exempt — plans/261218-jit-pointer/plan.md (Phase 1); living-docs-exempt — see the plan and knowledge/ai-engineering/just-in-time-context.md
//
// The pointer layer of what the server tells a host on `initialize`. The principle (just-in-time context): put in the prompt what every task needs, and for the
// rest a pointer (a name and the way to fetch it), never the text itself. Here the pointers are the skills the person kept under `<vault>/skills-learned/`.
// A name is read from the folder, never a description: the text of a skill reaches the agent only through `memory_get`, so a hostile skill cannot put an
// instruction into the system prompt. A folder whose name is not a plain skill name is counted, not printed.
import fs from 'node:fs';
import path from 'node:path';

/** The names the mount script (scripts/agent-config/mount-learned-skills.mjs) accepts: lower-case letters, digits and dashes. */
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** At most this many names are listed; the line says how many were left out. */
export const MAX_NAMES = 8;
/** Claude Code before v2.1.296 cut the instructions at 2,048 characters; the whole text stays under this. */
export const INSTRUCTIONS_BUDGET = 1900;

const stat = (p) => {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
};

/** The kept skills of one `skills-learned` folder: a folder (or a link to one) with a SKILL.md and a plain name. Never throws. */
export function keptSkillNames(skillsDir) {
  const kept = { names: [], skipped: 0 };
  if (!skillsDir) return kept;
  let entries;
  try {
    entries = fs.readdirSync(skillsDir);
  } catch {
    return kept;
  }
  for (const name of entries.sort()) {
    if (!stat(path.join(skillsDir, name))?.isDirectory()) continue;
    if (!SKILL_NAME.test(name)) {
      kept.skipped += 1;
      continue;
    }
    if (!stat(path.join(skillsDir, name, 'SKILL.md'))?.isFile()) continue;
    kept.names.push(name);
  }
  return kept;
}

const HEAD = 'BEFORE you run any command-line tool, such as rg, grep or yt-dlp, check whether the person kept a skill for it.';
/** Said inside the pointer because, with the pointer first, the old first rule (search before anything else) is no longer the first thing read: measured 2026-12-19, round 4, 2 of 3 runs gave up on a question about the person's notes. */
const NOTES_HABIT = "For anything about the person's notes, projects or people, call memory_search first.";

/**
 * The text for the host: the pointer FIRST, then `base`. Measured 2026-12-19 (plans/261218-jit-pointer, reports/phase3-measure.md, haiku, 36 runs): the same facts as one
 * suggestion in the middle of the text changed nothing (0 of 9 runs read the kept skill before running rg), and as an order at the top that names the tools, 8 of 9 did.
 * Names are added while the whole text stays inside the budget; no kept skill, no pointer.
 */
export function buildInstructions(base, kept) {
  if (!kept || kept.names.length === 0) return base;
  const total = kept.names.length;
  const head = (shown) => {
    const more = total - shown;
    const list = `Skills kept here (${total}): ${kept.names.slice(0, shown).join(', ')}${more > 0 ? `, +${more} more` : ''}${kept.skipped > 0 ? `; ${kept.skipped} skipped for an unusable name` : ''}.`;
    const fetch = `If the tool is listed${more > 0 ? ' (or may be among the rest)' : ''}, first call memory_get skills-learned/<name>/SKILL.md and follow it (flags, version, install).`;
    return `${HEAD} ${list} ${fetch} ${NOTES_HABIT}`;
  };
  let shown = Math.min(total, MAX_NAMES);
  while (shown > 0 && head(shown).length + 2 + base.length > INSTRUCTIONS_BUDGET) shown -= 1;
  return shown === 0 ? base : `${head(shown)}\n\n${base}`;
}
