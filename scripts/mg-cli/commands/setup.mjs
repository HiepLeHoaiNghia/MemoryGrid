// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18, threshold T30); living-docs-exempt — see the plan
// `mg setup`: the whole first run in one command, the way a person expects from a tool they just installed.
//   1. a notes folder and ~/.config/memorygrid/vaults.yaml (`mg memory init`), unless a vaults file already exists;
//   2. the memory server connected to the agent host (`mg memory connect`; Claude Code only: omp has no command to run, its line is printed);
//   3. the two hooks of that host (the recall hook and the skill usage log hook: `mg memory hook add`).
// A preview unless `--apply`. Every step is the command of its own name, so what is done is what each of them would do, and a second run changes nothing.
// `--remove --apply` takes the hooks out (the files go back to the bytes they had) and removes the server from Claude Code; the notes and vaults.yaml are never touched.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { SERVER_NAME, connectPlan } from '../../memory-core/connect.mjs';
import { runHook } from '../../memory-core/hook-install.mjs';
import { applyInit, planInit } from '../../memory-core/presets.mjs';
import { readVaultConfig } from '../../memory-core/vault-config.mjs';

const HOSTS = ['claude-code', 'omp'];
const COMMAND = { 'claude-code': 'claude' };
const KINDS = ['recall', 'usage'];

/** Is `name` an executable file in one of the folders of PATH? */
export function onPath(name, env = process.env) {
  return String(env.PATH ?? '').split(path.delimiter).filter(Boolean).some((dir) => {
    try {
      fs.accessSync(path.join(dir, name), fs.constants.X_OK);
      return fs.statSync(path.join(dir, name)).isFile();
    } catch {
      return false;
    }
  });
}

const claude = (args, env) => spawnSync('claude', args, { env, encoding: 'utf8', timeout: 60_000 });

/** The hosts to set up: the one named, both for `all`, or (by default) those whose command is on PATH. */
export function chooseHosts(host, env = process.env) {
  if (host === undefined || host === 'auto') return HOSTS.filter((h) => (COMMAND[h] ? onPath(COMMAND[h], env) : onPath(h, env)));
  if (host === 'all') return [...HOSTS];
  if (!HOSTS.includes(host)) throw new Error(`--host must be one of: ${HOSTS.join(', ')}, all, auto (not "${host}")`);
  return [host];
}

/** What is true now and what each step would do. Reads only. */
export function planSetup({ hosts, vault, remove = false, env = process.env, home = os.homedir(), settings, agentDir }) {
  const steps = [];
  const config = readVaultConfig({ env });
  if (!remove) {
    if (config) steps.push({ id: 'vault', do: false, text: `notes folder: already set (${config.file})${vault ? `; --vault ${vault} was not used, because a vaults file exists` : ''}` });
    else {
      const into = path.resolve(vault ?? path.join(home, 'memorygrid-notes'));
      steps.push({ id: 'vault', do: true, into, text: `make the notes folder ${into} and write the vaults file` });
    }
  } else steps.push({ id: 'vault', do: false, text: 'notes folder and vaults file: left as they are (nothing here deletes notes)' });
  for (const host of hosts) {
    if (host === 'claude-code') {
      if (!onPath('claude', env)) { steps.push({ id: 'connect:claude-code', do: false, missing: 'claude', text: '`claude` is not on your PATH, so Claude Code cannot be connected from here' }); }
      else {
        const connected = claude(['mcp', 'get', SERVER_NAME], env).status === 0;
        if (remove) steps.push({ id: 'connect:claude-code', do: connected, text: connected ? `remove ${SERVER_NAME} from Claude Code (claude mcp remove ${SERVER_NAME})` : `Claude Code: ${SERVER_NAME} is not connected` });
        else steps.push({ id: 'connect:claude-code', do: !connected, text: connected ? `Claude Code: ${SERVER_NAME} is already connected` : 'connect the memory server to Claude Code (claude mcp add ...)' });
      }
    } else {
      steps.push({ id: 'connect:omp', do: false, text: `omp: ${connectPlan({ host: 'omp', env }).lines.slice(-1)[0]}   <- type this inside omp (there is no command to run for you)` });
    }
    // Out in the reverse order they went in: each hook then puts back the bytes the file had before it was added.
    for (const kind of remove ? [...KINDS].reverse() : KINDS) {
      const r = runHook({ host, action: remove ? 'remove' : 'add', kind, apply: false, env, home, settings, agentDir });
      steps.push({ id: `hook:${kind}:${host}`, do: r.changed, host, kind, text: r.changed ? `${remove ? 'remove' : 'add'} the ${kind === 'usage' ? 'skill usage log' : 'recall'} hook of ${host} (${r.file})` : `${host}: the ${kind === 'usage' ? 'skill usage log' : 'recall'} hook is ${remove ? 'not installed' : 'already installed'}` });
    }
  }
  return steps;
}

/** Do the steps that say so, in order; stops at the first one that fails. */
export function applySetup(steps, { remove = false, env = process.env, home = os.homedir(), settings, agentDir } = {}) {
  const done = [];
  for (const s of steps) {
    if (!s.do) continue;
    if (s.id === 'vault') { applyInit(planInit({ into: s.into, env })); done.push(s.id); continue; }
    if (s.id === 'connect:claude-code') {
      const plan = connectPlan({ host: 'claude-code', env });
      const r = claude(remove ? ['mcp', 'remove', SERVER_NAME] : plan.apply.args, env);
      if (r.status !== 0) throw new Error(`\`claude\` exited with ${r.status}${r.stderr ? `: ${r.stderr.trim().split('\n')[0]}` : ''}; what was done before is listed above`);
      done.push(s.id);
      continue;
    }
    runHook({ host: s.host, action: remove ? 'remove' : 'add', kind: s.kind, apply: true, env, home, settings, agentDir });
    done.push(s.id);
  }
  return done;
}

export async function runSetupCommand(sub, rest = []) {
  const { values } = parseArgs({ args: [sub, ...rest].filter((a) => a !== undefined), options: { host: { type: 'string' }, vault: { type: 'string' }, apply: { type: 'boolean' }, remove: { type: 'boolean' }, json: { type: 'boolean' }, settings: { type: 'string' }, 'agent-dir': { type: 'string' } } });
  const env = process.env;
  const hosts = chooseHosts(values.host, env);
  if (values.vault && values.remove) throw new Error('--vault belongs to the first run, not to --remove');
  const explicitMissing = values.host && values.host !== 'auto' && values.host !== 'all' && COMMAND[values.host] && !onPath(COMMAND[values.host], env);
  if (explicitMissing && values.apply) throw new Error(`\`${COMMAND[values.host]}\` is not on your PATH, so nothing was changed. Install it (or fix PATH) and run this again; the line to run by hand is printed by: mg memory connect ${values.host}`);
  const steps = planSetup({ hosts, vault: values.vault, remove: Boolean(values.remove), env, settings: values.settings, agentDir: values['agent-dir'] });
  let done = [];
  if (values.apply) done = applySetup(steps, { remove: Boolean(values.remove), env, settings: values.settings, agentDir: values['agent-dir'] });
  const lines = [
    hosts.length ? `${values.remove ? 'take out' : 'set up'} for: ${hosts.join(', ')}` : 'no agent host found on this machine (neither `claude` nor `omp` is on your PATH); use --host to name one',
    ...steps.map((s) => `  ${values.apply ? (s.do ? 'done  ' : 'skip  ') : (s.do ? 'would ' : 'ok    ')}${s.text}`),
    values.apply ? (done.length ? `${done.length} step(s) done.` : 'nothing to do: it was all in place already.') : `preview: nothing was changed. ${steps.some((s) => s.do) ? `Add --apply to do the ${steps.filter((s) => s.do).length} step(s) marked "would".` : 'There is nothing to do.'}`,
    ...(values.remove ? [] : ['Search by meaning is optional (keyword search works already); to turn it on, run: memorygrid memory vectors']), // plan-exempt — plans/261217-vectors-ux/plan.md (Phase 1, T5)
  ];
  console.log(values.json ? JSON.stringify({ hosts, apply: Boolean(values.apply), remove: Boolean(values.remove), steps: steps.map(({ id, do: d, text }) => ({ id, do: d, text })), done }) : lines.join('\n'));
}
