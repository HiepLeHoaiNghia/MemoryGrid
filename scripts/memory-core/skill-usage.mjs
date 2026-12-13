// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 11b, threshold T17). living-docs-exempt — see the plan.
//
// The skill usage log: one JSON line per use of a skill by an agent, {skill, status: 'ok'|'fail', timestamp, source, error?}, the shape of the private repository's
// logs/skills-telemetry.jsonl. Only the name of the skill, whether it worked, when, which agent host reported it, and (for a failure) the first 200 characters of the error are
// written: never the prompt, the skill text, the arguments or the answer. The log is read by `mg skill board`.
//
// What counts as a use, by host (facts read from each agent's own documentation and, for the Claude Code `Skill` input, from real transcripts on the author's machine, 2026-12-04):
//   claude-code  PostToolUse / PostToolUseFailure of the `Skill` tool (tool_input.skill) = the model used the skill; UserPromptExpansion with expansion_type "slash_command"
//                (command_name) = the person typed /name. The second also fires for custom commands that are not skills.
//   omp          `tool_result` of `read` on `skill://<name>` or `skill://<name>/SKILL.md` (a read of another file inside the skill is not counted a second time).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const ERROR_KEEP = 200;

/** Where the usage log lives: next to the other per-person settings, not in a vault (it describes this machine's agents). */
export const usageLogFile = ({ env = process.env, home = os.homedir() } = {}) => path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'memorygrid', 'skill-usage.jsonl');

/** `{skill, status, source, error?}` for a Claude Code hook event, or null when the event is not a skill use. */
export function usageFromClaudeEvent(input) {
  if (!input || typeof input !== 'object') return null;
  const event = input.hook_event_name;
  if ((event === 'PostToolUse' || event === 'PostToolUseFailure') && input.tool_name === 'Skill') {
    const skill = input.tool_input?.skill;
    if (typeof skill !== 'string') return null;
    const name = skill.replace(/^\//, '');
    if (!NAME.test(name)) return null;
    if (event === 'PostToolUse') return { skill: name, status: 'ok', source: 'claude-code' };
    return { skill: name, status: 'fail', source: 'claude-code', ...(typeof input.error === 'string' && input.error ? { error: input.error.slice(0, ERROR_KEEP) } : {}) };
  }
  if (event === 'UserPromptExpansion' && input.expansion_type === 'slash_command' && typeof input.command_name === 'string' && NAME.test(input.command_name)) {
    return { skill: input.command_name, status: 'ok', source: 'claude-code' };
  }
  return null;
}

/** The skill an omp `read` of a `skill://` address names, or null (another tool, another scheme, a file inside the skill). */
export function skillOfOmpRead(toolName, input) {
  if (toolName !== 'read') return null;
  const target = input?.path ?? input?.file_path ?? input?.url;
  if (typeof target !== 'string') return null;
  const m = /^skill:\/\/([^/]+)(?:\/SKILL\.md)?$/.exec(target.trim());
  return m && NAME.test(m[1]) ? m[1] : null;
}

/** Appends one line. The folder is made when needed; a line is one write, so two agents writing at once do not mix lines. */
export function appendUsage(file, entry, now = new Date()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ skill: entry.skill, status: entry.status, timestamp: now.toISOString(), source: entry.source, ...(entry.error ? { error: entry.error } : {}) })}\n`, { mode: 0o600 });
}
