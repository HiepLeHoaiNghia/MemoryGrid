// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 11, threshold T15). living-docs-exempt — see the plan.
//
// `mg skill eval | results | key`: measure a skill with your own model. The engine ships this as its `skill` group; the private repository keeps its own `mg skill` registry
// commands and hands these three subcommands to this file. Nothing is sent to a model until --yes, and the key is only ever in the Keychain (see memory-core/skill-eval-keys.mjs).
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { INSTALL_ROOT } from '../lib/target-root.mjs';

const lines = (list) => list.join('\n');

async function evalCommand(rest) {
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: { provider: { type: 'string' }, model: { type: 'string' }, 'base-url': { type: 'string' }, command: { type: 'string' }, timeout: { type: 'string' }, yes: { type: 'boolean' }, json: { type: 'boolean' }, plan: { type: 'boolean' }, 'expect-calls': { type: 'string' } },
  });
  const [skill] = positionals;
  if (!skill) throw new Error('usage: mg skill eval <skill> --provider=ollama|openai --model=<name> [--base-url=<address>] [--plan] [--yes] [--json]   or   mg skill eval <skill> --provider=cli --command="claude -p" [--model=<label>] [--timeout=<seconds>] [--yes]');
  const { planEval, runEval, saveReport, describeProvider } = await import('../../memory-core/skill-eval.mjs');
  const { PROVIDERS, chat, checkBase, splitCommand, describeCli } = await import('../../memory-core/skill-eval-providers.mjs');
  const { getKey, scrub } = await import('../../memory-core/skill-eval-keys.mjs');
  const plan = planEval(INSTALL_ROOT, skill);
  if (values.plan) {
    console.log(values.json ? JSON.stringify(plan) : `${plan.skill}: ${plan.cases} cases (${plan.negative} negative), so ${plan.calls} calls to your model: every case with the skill and without it`);
    return;
  }
  const kind = values.provider;
  if (!PROVIDERS[kind]) throw new Error(`--provider must be one of: ${Object.keys(PROVIDERS).join(', ')}`);
  if (kind === 'cli') {
    if (!values.command) throw new Error('--command is required with --provider=cli: the program and its options, for example --command="claude -p"');
    if (values['base-url']) throw new Error('--base-url does not go with --provider=cli');
  } else {
    if (values.command || values.timeout !== undefined) throw new Error('--command and --timeout belong to --provider=cli');
    if (!values.model) throw new Error('--model is required: the name of the model to ask (for Ollama, one you have pulled)');
  }
  let timeoutMs;
  if (values.timeout !== undefined) {
    const s = Number(values.timeout);
    if (!Number.isInteger(s) || s < 1 || s > 3600) throw new Error('--timeout must be a whole number of seconds from 1 to 3600');
    timeoutMs = s * 1000;
  }
  const words = kind === 'cli' ? splitCommand(values.command) : null;
  const baseUrl = kind === 'cli' ? null : checkBase(kind, values['base-url'] ?? PROVIDERS[kind].defaultBase);
  const { key } = PROVIDERS[kind].needsKey ? getKey(kind) : { key: null };
  if (PROVIDERS[kind].needsKey && !key) throw new Error(`no key for ${kind}: store one with "printf '%s' <key> | mg skill key set ${kind}"`);
  const provider = kind === 'cli' ? describeCli({ command: values.command, model: values.model }) : describeProvider({ kind, model: values.model, baseUrl });
  if (!values.yes) {
    console.error(kind === 'cli'
      ? `not run: this would start ${JSON.stringify(words)} ${plan.calls} times (${plan.cases} cases, each with and without the skill), with the question on its standard input unless a word holds {prompt}. It uses that program's own login and plan. Nothing was started. Add --yes to run it.`
      : `not run: this would send ${plan.calls} requests (${plan.cases} cases, each with and without the skill) to ${provider.host}, model ${provider.model}. Nothing was sent. Add --yes to run it.`);
    process.exitCode = 1;
    return;
  }
  if (values['expect-calls'] !== undefined && Number(values['expect-calls']) !== plan.calls) throw new Error(`you agreed to ${values['expect-calls']} requests but this skill would send ${plan.calls}: nothing was sent`);
  const { catalogue } = await import('../../memory-core/manual.mjs');
  try {
    const report = await runEval({ root: INSTALL_ROOT, skill, tools: catalogue(), provider, chatFn: (system, user) => chat({ kind, baseUrl, model: values.model, key, system, user, command: values.command, timeoutMs }) });
    const { defaultVaultRoot } = await import('../../memory-core/vaults.mjs');
    const file = saveReport(defaultVaultRoot(), report, key);
    const t = report.totals;
    const summary = { skill: report.skill, file, calls: report.calls, with: t.with, without: t.without, ...(report.aborted ? { aborted: report.aborted } : {}) };
    console.log(scrub(values.json ? JSON.stringify(summary) : lines([`${report.skill}: with the skill ${t.with.passed}/${t.with.total}, without it ${t.without.passed}/${t.without.total} (${t.with.errors + t.without.errors} failed calls)`, ...(report.aborted ? [`ABORTED: ${report.aborted}`] : []), `report: ${file}`]), key));
  } catch (e) {
    throw new Error(scrub(e.message, key));
  }
}

async function resultsCommand(rest) {
  const { values } = parseArgs({ args: rest, options: { json: { type: 'boolean' } } });
  const { listReports } = await import('../../memory-core/skill-eval.mjs');
  const { PROVIDERS } = await import('../../memory-core/skill-eval-providers.mjs');
  const { keyStatus } = await import('../../memory-core/skill-eval-keys.mjs');
  const { defaultVaultRoot } = await import('../../memory-core/vaults.mjs');
  const providers = Object.fromEntries(Object.entries(PROVIDERS).map(([kind, p]) => [kind, { label: p.label, needs_key: p.needsKey, default_base: p.defaultBase, ...(p.suggestions ? { suggestions: p.suggestions } : {}), ...(p.needsKey ? { key: keyStatus(kind) } : {}) }]));
  const reports = listReports(defaultVaultRoot(process.env, { read: true })); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 46, T129): looking is not writing
  if (values.json) { console.log(JSON.stringify({ providers, reports })); return; }
  console.log(lines([...reports.map((r) => `${r.date.slice(0, 10)}  ${r.skill}  with ${r.totals.with.passed}/${r.totals.with.total}  without ${r.totals.without.passed}/${r.totals.without.total}  ${r.provider.kind} ${r.provider.model}`), reports.length ? '' : 'no skill has been measured yet: mg skill eval <skill> --provider=... --model=... --yes']));
}

async function keyCommand(rest) {
  const [action, provider, ...more] = rest;
  if (!['set', 'status', 'delete'].includes(action) || !provider || more.length) throw new Error('usage: mg skill key set|status|delete <provider>   (set reads the key from stdin: printf \'%s\' <key> | mg skill key set openai)');
  const keys = await import('../../memory-core/skill-eval-keys.mjs');
  if (action === 'status') { console.log(JSON.stringify(keys.keyStatus(provider))); return; }
  if (action === 'delete') { console.log(keys.deleteKey(provider) ? 'key removed from the Keychain' : 'there was no stored key'); return; }
  if (process.stdin.isTTY) throw new Error('give the key on stdin so it is not left in your shell history: printf \'%s\' <key> | mg skill key set ' + provider);
  keys.setKey(provider, fs.readFileSync(0, 'utf8').trim());
  console.log(`key for ${provider} stored in the macOS Keychain`);
}

/** The skill health table: the rows the Skills tab shows (usage from the usage log, eval from the saved reports). */
async function boardCommand(rest) {
  const { values } = parseArgs({ args: rest, options: { json: { type: 'boolean' } } });
  const { skillBoardFor } = await import('../../memory-core/skill-board.mjs');
  const { defaultVaultRoot } = await import('../../memory-core/vaults.mjs');
  const { readVaultConfig, writableVault } = await import('../../memory-core/vault-config.mjs');
  const config = readVaultConfig({ env: process.env });
  const home = (await import('node:os')).homedir(); // plan-exempt — plans/261217-skills-everywhere/plan.md (Phase 1, T2): the board lists the skills installed on this machine too
  const board = await skillBoardFor({ root: INSTALL_ROOT, home, vault: defaultVaultRoot(process.env, { read: true }), vaultName: config ? writableVault(config).name : null }); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 46, T129): looking is not writing
  if (values.json) { console.log(JSON.stringify(board)); return; }
  console.log(lines([...board.skills.map((s) => `${s.health.padEnd(24)} ${s.name.padEnd(28)} uses ${String(s.totalRuns).padStart(3)}  ok ${s.successRate.padStart(4)}  eval ${s.evalScore.padStart(8)}  delta ${s.delta.padStart(4)}`), ...(board.usage_lines_skipped ? [`${board.usage_lines_skipped} lines of ${board.usage_log} were not read (not JSON, or no skill or timestamp)`] : [])]));
}

// plan-exempt — plans/261217-skills-everywhere/plan.md (Phase 1, T3): `keep` stores the skills an agent host installed on this machine in the vault; a preview unless --apply.
async function keepCommand(rest) {
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { apply: { type: 'boolean' }, json: { type: 'boolean' } } });
  const os = await import('node:os');
  const { keepSkills, keepLines } = await import('../../memory-core/skill-keep.mjs');
  const { resolveLearnedVault } = await import('../../agent-config/learned-vault.mjs');
  const result = await keepSkills({ home: os.homedir(), root: INSTALL_ROOT, vault: resolveLearnedVault({}), names: positionals, apply: Boolean(values.apply) });
  console.log(values.json ? JSON.stringify(result) : lines(keepLines(result)));
}

const SUB = { eval: evalCommand, results: resultsCommand, key: keyCommand, board: boardCommand, keep: keepCommand };

/** The three subcommands of `mg skill` that measure a skill. */
export async function runSkillEvalCommand(sub, rest = []) {
  if (!Object.hasOwn(SUB, sub)) throw new Error(`unknown: mg skill ${sub} (${Object.keys(SUB).join('|')})`);
  await SUB[sub](rest);
}

export const EVAL_SUBCOMMANDS = Object.keys(SUB);
