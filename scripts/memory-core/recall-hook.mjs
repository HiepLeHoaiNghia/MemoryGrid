#!/usr/bin/env node
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 12, threshold T16). living-docs-exempt — see the plan.
//
// The command an agent host runs for each prompt (Claude Code: a UserPromptSubmit hook, which adds plain stdout to the model's context; omp: called by the hook module
// `mg memory hook add omp` writes). It reads `{"prompt": "..."}` on stdin and prints the reminder from recall.mjs, or nothing.
// It never fails a prompt: whatever goes wrong (no config, no index, a dead Ollama, a corrupt index, too slow) ends with exit code 0 and no output, and a deadline ends it.
// MG_RECALL=off switches it off; MG_RECALL_DEADLINE_MS (default 2000) moves the deadline.
const DEADLINE_MS = Math.max(200, Number(process.env.MG_RECALL_DEADLINE_MS) || 2000);

const quit = () => process.exit(0);
setTimeout(quit, DEADLINE_MS);

async function readStdin() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) raw += chunk;
  return raw;
}

try {
  if (process.env.MG_RECALL === 'off') quit();
  const input = JSON.parse(await readStdin());
  const { recall } = await import('./recall.mjs');
  const text = await recall(input?.prompt ?? input?.text ?? '');
  if (text) process.stdout.write(`${text}\n`, quit);
  else quit();
} catch {
  quit();
}
