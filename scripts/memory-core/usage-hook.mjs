#!/usr/bin/env node
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 11b, threshold T17). living-docs-exempt — see the plan.
//
// The command a Claude Code hook runs (PostToolUse and PostToolUseFailure on the Skill tool, UserPromptExpansion): reads the event JSON on stdin and, when it is the use of a
// skill, appends one line to the usage log. It prints nothing and always exits 0, so it can never change or delay what the agent does. MG_SKILL_USAGE=off turns it off;
// MG_SKILL_USAGE_FILE names another log (tests).
import fs from 'node:fs';
import { usageFromClaudeEvent, appendUsage, usageLogFile } from './skill-usage.mjs';

function main() {
  if (process.env.MG_SKILL_USAGE === 'off') return;
  let input;
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    return;
  }
  const entry = usageFromClaudeEvent(input);
  if (!entry) return;
  try {
    appendUsage(process.env.MG_SKILL_USAGE_FILE || usageLogFile(), entry);
  } catch {
    return;
  }
}

main();
process.exit(0);
