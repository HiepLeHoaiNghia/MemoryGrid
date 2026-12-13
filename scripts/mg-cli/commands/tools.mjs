// plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
// living-docs-exempt — mg-cli entry point; behaviour is in docs/features/extensions/extension-learning/feature.md (read this turn).
//
// mg tools list [--json]
// mg tools check <name> [--json]
// mg tools propose <name> [--json]
// all three also take --vault=<dir> (the vault whose skills-learned/ is read), --registry=<dir> (the extension registry folder) and --unmanaged=<uv,npm,brew> (which package
// managers are listed for programs no skill names: default uv,npm; --unmanaged= lists none; an unknown word is a refusal).
//
// The inventory of everything the brain learned (scripts/agent-config/tools-inventory.mjs). It probes with fixed forms and RUNS NOTHING ELSE: `propose` prints a command as
// text, and the person approves and runs it. With --json: one JSON object on stdout; a refusal is one line on stderr and exit 1. A check that finds a problem is an answer,
// not a failure: it prints { ok: false, steps } and exits 0, so the desktop app can show the steps.
// Subcommands are looked up in COMMANDS (a repo rule: no chains of if/else on a name).
//
// Test seam: MG_TOOLS_PROBES_FILE names a JSON file of canned probe answers (see fixtureProbes); nothing real runs then.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { inventory, checkTool, proposeTool } from '../../agent-config/tools-inventory.mjs';

const OPTIONS = { json: { type: 'boolean' }, vault: { type: 'string' }, registry: { type: 'string' }, unmanaged: { type: 'string' } };
const pad = (s, n) => String(s ?? '-').padEnd(n);

/** Canned probe answers: { which: {bin: path}, version: {bin: text}, head: {url: sha}, hash: {url: sha}, exists: [path], real: {path: path}, health: {url: status}, uv: [..], brew: [..], npm: [..] }. */
export function fixtureProbes(w = {}) {
  return {
    which: async (b) => w.which?.[b] ?? null,
    version: async (b) => {
      if (!w.version || !(b in w.version)) throw new Error(`${b}: no version`);
      return w.version[b];
    },
    repoHead: async (u) => w.head?.[u] ?? '',
    docsHash: async (u) => w.hash?.[u] ?? '',
    exists: async (p) => (w.exists ?? []).includes(p),
    realpath: async (p) => w.real?.[p] ?? p,
    health: async (u) => w.health?.[u] ?? null,
    uvTools: async () => w.uv ?? [],
    brewLeaves: async () => w.brew ?? [],
    npmGlobals: async () => w.npm ?? [],
  };
}

function optionsOf(values, injected) {
  const file = process.env.MG_TOOLS_PROBES_FILE;
  const probes = injected.probes ?? (file ? fixtureProbes(JSON.parse(fs.readFileSync(file, 'utf8'))) : undefined);
  return { vault: values.vault, registryDir: values.registry, unmanaged: values.unmanaged, probes, ...(injected.home ? { home: injected.home } : {}), ...(injected.root ? { root: injected.root } : {}), ...(injected.now ? { now: injected.now } : {}) };
}

const needName = (verb) => ([name]) => {
  if (!name) throw new Error(`usage: mg tools ${verb} <name> [--json]`);
  return name;
};

const printList = (inv) => {
  console.log(`${pad('name', 24)}${pad('kind', 9)}${pad('pinned', 14)}${pad('actual', 14)}${pad('status', 10)}${pad('installed by', 16)}detail`);
  for (const t of inv.tools) console.log(`${pad(t.name, 24)}${pad(t.kind, 9)}${pad(t.pinned, 14)}${pad(t.actual, 14)}${pad(t.status, 10)}${pad(t.installed_by, 16)}${t.detail}`);
  if (inv.unmanaged.length) console.log(`\ninstalled with no skill (ask the agent to learn one): ${inv.unmanaged.map((u) => `${u.name}${u.version ? ` ${u.version}` : ''} (${u.installed_by})`).join(', ')}`);
  for (const s of inv.skipped) console.log(`  skipped ${s.name}: ${s.reason}`);
};
const printCheck = (r) => {
  for (const s of r.steps) console.log(`${s.ok ? '✓' : '✗'} ${s.step}${s.ok || !s.fix ? '' : `\n    ${s.fix}`}`);
  console.log(`${r.name}: ${r.status}`);
};
const printPropose = (r) => {
  console.log(`${r.name}: ${r.action}${r.command ? `  ${r.command}` : ''}\n  ${r.reason}`);
  if (r.command) console.log('  Not run: it needs your approval.');
};

/** Each subcommand: how it takes its argument, what it asks the inventory, how a person reads the answer. */
const COMMANDS = {
  list: { ask: (options) => inventory(options), show: printList },
  check: { name: needName('check'), ask: (options, name) => checkTool(options, name), show: printCheck },
  propose: { name: needName('propose'), ask: (options, name) => proposeTool(options, name), show: printPropose },
};

export async function runToolsCommand(sub, rest, injected = {}) {
  const command = Object.hasOwn(COMMANDS, sub) ? COMMANDS[sub] : null;
  if (!command) throw new Error(`unknown "mg tools" subcommand: ${sub} (known: ${Object.keys(COMMANDS).join(', ')})`);
  const { positionals, values } = parseArgs({ args: rest, allowPositionals: true, options: OPTIONS });
  const answer = await command.ask(optionsOf(values, injected), command.name?.(positionals));
  if (values.json) return console.log(JSON.stringify(answer, null, 2));
  command.show(answer);
}
