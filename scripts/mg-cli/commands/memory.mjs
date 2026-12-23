// plan: plans/ms-261124-engine-scope-allowlist/plan.md (step 10), plans/ms-261124-vaults-single-index/plan.md (steps 3-5). living-docs-exempt — mg-cli entry point; the vault settings are documented in memory-core/vaults.mjs.
//
// `mg memory status`: say what is true about each vault, so nothing is lost silently. Counts and the names the person chose, never a note's text.
// `mg memory init`: write a vaults.yaml (and folders) from a preset, or the smallest valid one. Never overwrites an existing file.
import { parseArgs } from 'node:util';
import { readVaultConfig, describeVaults, defaultVaultRoot, lookVaultRoot, renewScopeHint } from '../../memory-core/vaults.mjs';
import { listPresets, loadPreset, planInit, applyInit } from '../../memory-core/presets.mjs';
import { spawnSync } from 'node:child_process';
import * as vectors from '../../memory-core/vectors-setup.mjs';
import { connectPlan, HOSTS } from '../../memory-core/connect.mjs';

function statusLines(rows, config) {
  const out = [config ? `vaults file: ${config.file}` : 'vaults file: none (one vault: MG_MEMORY_VAULT, or the current folder)'];
  out.push(`search mode: ${config?.search?.mode ?? 'keywords, plus search by meaning when Ollama is set up'}`);
  for (const r of rows) {
    out.push('', `${r.name}  ${r.path}`);
    if (r.note) out.push(`  ${r.note}`); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 47, T132)
    out.push(`  mode: ${r.mode}${r.mode === 'read' ? '  (searched, never written into)' : ''}`);
    out.push(`  files indexed: ${r.files}`);
    out.push(`  hidden by .gitignore: ${r.hidden_by_gitignore}${r.hidden_by_gitignore ? '  (not searchable; set respect_gitignore: false in the vault to search them)' : ''}`);
    out.push(`  too large to index (over ${r.max_file_bytes} bytes): ${r.too_large}`);
    const s = r.semantic;
    const optional = vectors.optionalLine(s);
    if (optional) out.push('  keyword search: working', optional);
    else {
      out.push(s.on ? `  vector search: on (${s.model}${s.floor === 'measured' ? '' : `, similarity floor ${s.floor}`})` : `  vector search: off, because ${s.reason}`);
      if (!s.on && s.hint) out.push(`    ${s.hint}`);
    }
  }
  return out;
}

async function status(rest) {
  const config = readVaultConfig();
  const rows = await describeVaults(config);
  // `all` is every entry of the file, switched on or off (the screen that manages the vaults draws it); `vaults` is only what is open.
  const managed = config ? (await import('../../memory-core/vault-admin.mjs')).listVaults({ file: config.file }) : null;
  if (rest.includes('--json')) console.log(JSON.stringify({ file: config ? config.file : null, search: config?.search ?? {}, vaults: rows, all: managed ? managed.vaults : [], sets: managed ? managed.sets : {}, activeSet: managed ? managed.activeSet : null }, null, 2));
  else {
    console.log(statusLines(rows, config).join('\n'));
    // plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 2): a reminder and nothing else. It reads, it never moves a note; the person decides with `mg memory prune`.
    const { pruneCandidates, DEFAULT_PRUNE_DAYS } = await import('../../memory-core/archive.mjs');
    for (const r of rows) {
      if (r.mode === 'read') continue;
      let n = 0;
      try { n = pruneCandidates(r.path, { days: DEFAULT_PRUNE_DAYS }).length; } catch { /* a vault that cannot be read has no reminder */ }
      if (n) console.log(`${r.name}: ${n} one-off note${n === 1 ? '' : 's'} not touched for ${DEFAULT_PRUNE_DAYS} days: mg memory prune shows ${n === 1 ? 'it' : 'them'} (nothing changes until you add --apply)`);
    }
  }
}

async function init(rest) {
  const { values } = parseArgs({ args: rest, options: { preset: { type: 'string' }, 'preset-file': { type: 'string' }, into: { type: 'string' }, 'dry-run': { type: 'boolean' } } });
  if (values.preset && values['preset-file']) throw new Error('use --preset or --preset-file, not both');
  const preset = values.preset || values['preset-file'] ? loadPreset({ name: values.preset, file: values['preset-file'] }) : null;
  const plan = planInit({ preset, into: values.into });
  if (values['dry-run']) {
    console.log(`would write ${plan.cfgFile}:`);
    console.log(plan.text.trimEnd().split('\n').map((l) => `  ${l}`).join('\n'));
    for (const f of plan.folders) console.log(`would create ${f}`);
    console.log(`(presets available: ${listPresets().join(', ') || 'none'})`);
    return;
  }
  applyInit(plan);
  console.log(`wrote ${plan.cfgFile}`);
  for (const f of plan.folders) console.log(`created ${f}`);
  console.log('next: mg memory status');
}

// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, H1): `mg memory connect` replaces the configure script that could not connect any agent.
function connect(rest) {
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { apply: { type: 'boolean' }, http: { type: 'boolean' }, 'show-token': { type: 'boolean' }, url: { type: 'string' }, list: { type: 'boolean' } } });
  if (values.list || positionals.length === 0) {
    console.log('hosts (checked = the command or file shape was read in the host\'s own documentation):');
    for (const [name, h] of Object.entries(HOSTS)) console.log(`  ${name.padEnd(12)} ${h.verified ? 'checked    ' : 'NOT checked'}  ${h.title}`);
    console.log('\nmg memory connect <host> [--apply]                      the host starts the server itself, one per session: no port, no token (default)');
    console.log('mg memory connect <host> --http [--apply] [--url <address>] [--show-token]   one shared service for every session; it asks for an access token');
    return;
  }
  const host = positionals[0];
  if ((values.url || values['show-token']) && !values.http) throw new Error('--url and --show-token belong to the shared service: add --http');
  const plan = connectPlan({ host, transport: values.http ? 'http' : 'stdio', url: values.url, showToken: values['show-token'] });
  for (const w of plan.warnings) console.error(`note: ${w}`);
  console.log(plan.lines.join('\n'));
  if (!values.apply) return;
  if (!plan.apply) throw new Error(`${host} has no command this tool can run for you: use the text above`);
  const run = spawnSync(plan.apply.cmd, plan.apply.args, { stdio: 'inherit' });
  if (run.error) throw new Error(run.error.code === 'ENOENT' ? `\`${plan.apply.cmd}\` is not on your PATH: run the command above yourself` : String(run.error.message));
  if (run.status !== 0) throw new Error(`\`${plan.apply.cmd}\` exited with ${run.status}`);
}

// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, owner's request of 2026-12-02): the by-hand door to the memory tools. memory-core/manual.mjs is loaded when one of these runs,
// so `init` and `connect` still work on a Node too old for node:sqlite.
async function tools(rest) {
  const { positionals, values } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' } } });
  const { catalogue, toolsLines, oneToolLines } = await import('../../memory-core/manual.mjs');
  const cat = catalogue();
  if (positionals[0]) {
    const t = cat.find((x) => x.name === positionals[0]);
    if (!t) throw new Error(`no tool named "${positionals[0]}" (${cat.map((x) => x.name).join(', ')})`);
    console.log(values.json ? JSON.stringify(t, null, 2) : oneToolLines(t).join('\n'));
    return;
  }
  console.log(values.json ? JSON.stringify(cat, null, 2) : toolsLines(cat).join('\n'));
}
const manual = (op) => async (rest) => {
  const { runManual } = await import('../../memory-core/manual.mjs');
  const code = await runManual(op, rest);
  if (code) process.exitCode = code;
};
async function kg(rest) {
  const { MANUAL_OPS } = await import('../../memory-core/manual.mjs');
  const [what, ...more] = rest;
  if (!MANUAL_OPS.includes(`kg ${what}`)) throw new Error('usage: mg memory kg add|query|list|invalidate ...');
  await manual(`kg ${what}`)(more);
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 8, T12 and T12b): what is wrong with the notes, and which notes say the same thing. Read only, no model, no key.
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 54, T151): a command that only looks reads the first vault of the file, or the one named with --vault; a command that writes keeps the first writable one.
const VAULT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const lookRoot = (values) => {
  if (values.vault !== undefined && !VAULT_NAME.test(values.vault)) throw new Error('--vault must be the name of a vault of vaults.yaml: letters, digits, dots, dashes and underscores');
  return lookVaultRoot(process.env, { name: values.vault });
};

async function hygiene(rest) {
  const { values } = parseArgs({ args: rest, options: { json: { type: 'boolean' }, profile: { type: 'string' }, vault: { type: 'string' } } });
  if (values.profile !== undefined && values.profile !== 'default') throw new Error('--profile can only be "default" (the ordinary report); the vault\'s own rules are used without it');
  const { runHygiene, hygieneLines } = await import('../../memory-core/hygiene.mjs');
  const report = await runHygiene(lookRoot(values), { profile: values.profile });
  console.log(values.json ? JSON.stringify(report) : hygieneLines(report).join('\n'));
}

async function consolidateCmd(rest) {
  const { values } = parseArgs({ args: rest, options: { json: { type: 'boolean' }, similarity: { type: 'string' }, vault: { type: 'string' } } });
  const similarity = values.similarity === undefined ? undefined : Number(values.similarity);
  if (similarity !== undefined && !(similarity > 0 && similarity <= 1)) throw new Error('--similarity must be a number above 0 and up to 1');
  const { consolidate, consolidateLines } = await import('../../memory-core/consolidate.mjs');
  const report = consolidate(lookRoot(values), { similarity });
  console.log(values.json ? JSON.stringify(report) : consolidateLines(report).join('\n'));
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 10, T14): the skills that ship with the engine and the ones learned for the person.
async function skills(rest) {
  const { values } = parseArgs({ args: rest, options: { json: { type: 'boolean' }, check: { type: 'boolean' } } });
  const { listSkills, skillsLines } = await import('../../memory-core/skills.mjs');
  const report = await listSkills({ check: Boolean(values.check), home: (await import('node:os')).homedir() }); // plan-exempt — plans/261217-skills-everywhere/plan.md (Phase 1, T2): the list names the skills installed on this machine and not stored
  console.log(values.json ? JSON.stringify(report) : skillsLines(report).join('\n'));
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 12, T16): put the recall hook into an agent host and take it out again; a preview unless --apply.
async function hook(rest) {
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { apply: { type: 'boolean' }, json: { type: 'boolean' }, kind: { type: 'string' }, settings: { type: 'string' }, 'agent-dir': { type: 'string' } } });
  const [action, host, ...more] = positionals;
  if (!action || !host || more.length) throw new Error('usage: mg memory hook add|remove|status <claude-code|omp> [--kind=recall|usage|progress] [--apply] [--json]');
  const { runHook, hookLines } = await import('../../memory-core/hook-install.mjs');
  const result = runHook({ host, action, kind: values.kind, apply: Boolean(values.apply), settings: values.settings, agentDir: values['agent-dir'] });
  console.log(values.json ? JSON.stringify(result) : hookLines(result).join('\n'));
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 14b, T18): the topics that keep coming back in the person's own notes; reads only.
async function dreamCmd(rest) {
  const { values } = parseArgs({ args: rest, options: { json: { type: 'boolean' }, min: { type: 'string' }, top: { type: 'string' }, vault: { type: 'string' } } });
  const count = (key, v, dflt) => { if (v === undefined) return dflt; const x = Number(v); if (!Number.isInteger(x) || x < 2 || x > 1000) throw new Error(`--${key} must be a whole number from 2 to 1000`); return x; };
  const { dream, dreamLines, DEFAULTS } = await import('../../memory-core/dream.mjs');
  const report = dream(lookRoot(values), { min: count('min', values.min, DEFAULTS.min), top: count('top', values.top, DEFAULTS.top) });
  console.log(values.json ? JSON.stringify(report) : dreamLines(report).join('\n'));
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 17, T25): copy a folder of markdown and text files into the vault; a preview unless --apply.
async function importCmd(rest) {
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' }, apply: { type: 'boolean' }, into: { type: 'string' } } });
  if (positionals.length !== 1) throw new Error('usage: mg memory import <folder> [--into <folder inside the vault>] [--apply] [--json]');
  const { importFolder, importLines } = await import('../../memory-core/import.mjs');
  const report = importFolder({ source: positionals[0], vault: defaultVaultRoot(), into: values.into, apply: Boolean(values.apply) });
  console.log(values.json ? JSON.stringify(report) : importLines(report).join('\n'));
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18, T26): which old notes to look at first, and renewing them with a way back; a preview unless --apply.
async function reviewCmd(rest) {
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' }, days: { type: 'string' }, top: { type: 'string' }, renew: { type: 'boolean' }, undo: { type: 'boolean' }, apply: { type: 'boolean' }, vault: { type: 'string' } } });
  const whole = (key, v, dflt, min, max) => { if (v === undefined) return dflt; const x = Number(v); if (!Number.isInteger(x) || x < min || x > max) throw new Error(`--${key} must be a whole number from ${min} to ${max}`); return x; };
  const lib = await import('../../memory-core/review.mjs');
  const writes = Boolean(values.renew || values.undo);
  if (writes && values.vault !== undefined) throw new Error('--vault is for the list of old notes; renewing and undoing work in the first writable vault');
  const root = writes ? defaultVaultRoot() : lookRoot(values);
  if (values.renew && values.undo) throw new Error('--renew and --undo are two different things: do one at a time');
  if (values.renew) {
    const r = lib.renew(root, positionals, { apply: Boolean(values.apply) });
    const hint = renewScopeHint(process.env); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 55, T154): say why a note of a read vault is "no such note"
    if (hint) r.refused = r.refused.map((x) => (x.reason === 'there is no such note' ? { ...x, reason: `${x.reason} ${hint}` } : x));
    console.log(values.json ? JSON.stringify(r) : lib.actionLines(r, 'renew').join('\n'));
  } else if (values.undo) {
    const r = lib.undo(root, { apply: Boolean(values.apply) });
    console.log(values.json ? JSON.stringify(r) : lib.actionLines(r, 'undo').join('\n'));
  } else {
    if (positionals.length) throw new Error('to renew notes write: mg memory review --renew <note>... [--apply]');
    const r = lib.review(root, { days: whole('days', values.days, lib.DEFAULT_DAYS, 1, 36500), top: whole('top', values.top, lib.DEFAULT_TOP, 1, 1000) });
    console.log(values.json ? JSON.stringify(r) : lib.reviewLines(r).join('\n'));
  }
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, T139 g and T140): the flag that lets an agent with only MCP write through the screen tools; off unless a person turns it on.
async function agentWriteCmd(rest) {
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' } } });
  const lib = await import('../../memory-core/agent-write.mjs');
  const word = positionals[0] ?? 'status';
  if (word === 'roots') { // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 53, T148 e): the folders an agent with only MCP may import from; empty means none
    const [, action = 'list', folder, ...more] = positionals;
    if (more.length || !['list', 'add', 'remove'].includes(action) || (action === 'list') !== (folder === undefined)) throw new Error('usage: mg memory agent-write roots list | add <folder> | remove <folder> [--json]');
    const roots = action === 'list' ? lib.importRoots() : action === 'add' ? lib.addImportRoot(folder) : lib.removeImportRoot(folder);
    console.log(values.json ? JSON.stringify({ schema: 1, roots, file: lib.agentImportRootsPath() }) : roots.length ? `agents that only have MCP may import from:\n${roots.map((r) => `  ${r}`).join('\n')}` : 'no folder is allowed for import: an agent that only has MCP cannot import (allow one with: mg memory agent-write roots add <folder>)');
    return;
  }
  if (positionals.length > 1 || !['on', 'off', 'status'].includes(word)) throw new Error('usage: mg memory agent-write [on|off|status|roots ...] [--json]');
  const state = word === 'status' ? { on: lib.agentWriteOn(), file: lib.agentWritePath() } : lib.setAgentWrite(word === 'on');
  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 51, T143): the last five changes an agent applied, newest first, so the app can tell the person
  const recent = lib.recentAgentWrites(5);
  console.log(values.json ? JSON.stringify({ schema: 1, ...state, recent }) : `agents that only have MCP ${state.on ? 'MAY' : 'may NOT'} apply changes through the screen tools (${state.file})${recent.length ? `\nlast change: ${recent[0].ts} ${recent[0].what}` : ''}`);
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 19, T31 to T33): a made-up vault so every tab has something to show; `--use` and `--drop` add and remove one entry of vaults.yaml.
async function sampleCmd(rest) {
  const { values } = parseArgs({ args: rest, options: { into: { type: 'string' }, use: { type: 'boolean' }, drop: { type: 'boolean' }, state: { type: 'boolean' }, json: { type: 'boolean' } } });
  if (values.use && values.drop) throw new Error('--use and --drop are two different things: do one at a time');
  const lib = await import('../../memory-core/sample.mjs');
  const into = values.into ?? lib.defaultSampleDir();
  const say = (obj, lines) => console.log(values.json ? JSON.stringify(obj) : lines.join('\n'));
  if (values.state) {
    const s = lib.sampleState({ into });
    say(s, [`sample folder ${s.into}: ${s.exists ? 'written' : 'not written yet'}; ${s.used ? 'in use' : 'not in use'} (${s.file})`]);
    return;
  }
  if (values.drop) {
    const r = lib.dropSample({});
    say(r, [r.changed ? `removed the sample vault from ${r.file}${r.removedFile ? ' (it was the only entry, so the file is gone)' : ''}` : `${r.file} has no sample vault entry from this command: nothing changed`, `the folder ${into} is still there; delete it if you do not want it`]);
    return;
  }
  const written = lib.writeSample({ into });
  const lines = [`wrote ${written.notes} notes into ${written.vault}`, `a folder of 3 notes to try "import" on: ${written.importFolder}`];
  if (values.use) {
    const r = lib.useSample({ into });
    lines.push(r.changed ? `${r.created ? 'created' : 'added the sample vault to'} ${r.file}` : `${r.file} already has the sample vault`, 'to remove it again: mg memory sample --drop');
    written.used = true;
  } else {
    lines.push('to see it in the app and in mg: mg memory sample --use   (adds one entry to your vaults file; mg memory sample --drop takes it away)');
  }
  say(written, lines);
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18, T27): where the facts and the notes may disagree; reads only.
async function conflictsCmd(rest) {
  const { values } = parseArgs({ args: rest, options: { json: { type: 'boolean' }, similarity: { type: 'string' }, top: { type: 'string' }, vault: { type: 'string' } } });
  const similarity = values.similarity === undefined ? undefined : Number(values.similarity);
  if (similarity !== undefined && !(similarity > 0 && similarity <= 1)) throw new Error('--similarity must be a number above 0 and up to 1');
  const top = values.top === undefined ? undefined : Number(values.top);
  if (top !== undefined && !(Number.isInteger(top) && top >= 1 && top <= 100000)) throw new Error('--top must be a whole number from 1 to 100000');
  const { conflicts, conflictLines } = await import('../../memory-core/conflicts.mjs');
  const report = conflicts(lookRoot(values), { similarity, top });
  console.log(values.json ? JSON.stringify(report) : conflictLines(report).join('\n'));
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18, T29): one lesson proposed by the person's own model from a topic of `mg memory dream`; nothing is sent without --yes and nothing is written.
async function lessonCmd(rest) {
  const { values } = parseArgs({ args: rest, options: { json: { type: 'boolean' }, topic: { type: 'string' }, provider: { type: 'string' }, model: { type: 'string' }, 'base-url': { type: 'string' }, plan: { type: 'boolean' }, yes: { type: 'boolean' } } });
  const topic = values.topic === undefined ? 1 : Number(values.topic);
  if (!Number.isInteger(topic) || topic < 1 || topic > 1000) throw new Error('--topic must be the number of a topic of mg memory dream, from 1 to 1000');
  const lib = await import('../../memory-core/lesson.mjs');
  const { PROVIDERS, chat, checkBase } = await import('../../memory-core/skill-eval-providers.mjs');
  const { getKey, scrub } = await import('../../memory-core/skill-eval-keys.mjs');
  const kind = values.provider;
  if (!PROVIDERS[kind]) throw new Error(`--provider must be one of: ${Object.keys(PROVIDERS).join(', ')}`);
  if (!values.model) throw new Error('--model is required: the name of the model to ask (for Ollama, one you have pulled)');
  const baseUrl = checkBase(kind, values['base-url'] ?? PROVIDERS[kind].defaultBase);
  const root = defaultVaultRoot();
  const plan = lib.planLesson(root, { topic });
  const target = lib.describeTarget({ kind, model: values.model, baseUrl });
  if (values.plan) {
    console.log(values.json ? JSON.stringify({ plan: { topic: plan.rank, theme: plan.topic.theme, notes: plan.notes, system: plan.system, user: plan.user }, target }) : lib.planLines(plan, target).join('\n'));
    return;
  }
  if (!values.yes) {
    console.error(`not run: this would send ONE request to ${target.host}, model ${target.model}${target.local ? ' (this machine)' : ' (another machine; it would receive excerpts of your notes)'}. Nothing was sent. See exactly what with --plan, then add --yes.`);
    process.exitCode = 1;
    return;
  }
  const { key } = PROVIDERS[kind].needsKey ? getKey(kind) : { key: null };
  if (PROVIDERS[kind].needsKey && !key) throw new Error(`no key for ${kind}: store one with "printf '%s' <key> | mg skill key set ${kind}"`);
  try {
    const answer = await chat({ kind, baseUrl, model: values.model, key, system: plan.system, user: plan.user });
    const proposal = lib.parseProposal(answer, plan, root);
    console.log(scrub(values.json ? JSON.stringify({ proposal, save: lib.saveCommand(proposal) }) : lib.proposalLines(proposal).join('\n'), key));
  } catch (e) {
    throw new Error(scrub(e.message, key));
  }
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T66): add, remove, switch on or off, and name sets of the vaults in vaults.yaml. The folders are never touched.
async function vaultsCmd(rest) {
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' }, mode: { type: 'string' }, none: { type: 'boolean' }, out: { type: 'string' }, dir: { type: 'string' }, enc: { type: 'string' }, 'password-file': { type: 'string' }, 'password-stdin': { type: 'boolean' }, 'relock-after': { type: 'string' } } });
  const lib = await import('../../memory-core/vault-admin.mjs');
  const [verb = 'list', a, b] = positionals;
  const need = (what, v) => {
    if (!v) throw new Error(`mg memory vaults ${verb}: ${what} is needed`);
    return v;
  };
  if (verb === 'export') {
    // A copy of one vault's notes, as a zip with only the .md files (Phase 26, T68). The vault is not changed; an existing file is never replaced.
    const config = readVaultConfig();
    const vault = config?.all.find((v) => v.name === need('a name', a));
    if (!vault) throw new Error(`no vault named "${a}" in ${config ? config.file : 'the vaults file'}`);
    const { exportMarkdown, defaultZipPath } = await import('../../memory-core/vault-export.mjs');
    const done = exportMarkdown(vault, values.out ?? defaultZipPath(vault.name));
    console.log(values.json ? JSON.stringify(done) : `wrote ${done.file}: ${done.files} notes (${done.bytes} bytes), only the .md files`);
    return;
  }
  if (verb === 'lock' || verb === 'unlock' || verb === 'import-legacy') {
    // Locking with a password (Phase 26, T69 and T70). The password comes from a file, MG_VAULT_PASSPHRASE, standard input or a prompt that does not echo: never from an argument.
    const name = need('a name', a);
    const { readPassword } = await import('../../memory-core/vault-password.mjs');
    const protect = await import('../../memory-core/vault-protect.mjs');
    const password = await readPassword({ passwordFile: values['password-file'], passwordStdin: values['password-stdin'], confirm: verb === 'lock' });
    const dir = values.dir ?? '.';
    let result;
    if (verb === 'lock') result = await protect.lockPart({ name, dir, password });
    else if (verb === 'unlock') {
      const minutes = values['relock-after'] === undefined ? undefined : Number(values['relock-after']);
      if (minutes !== undefined && !(Number.isFinite(minutes) && minutes >= 1 && minutes <= 1440)) throw new Error('--relock-after is a number of minutes, from 1 to 1440');
      result = await protect.unlockPart({ name, dir, password, relockAfterMs: minutes === undefined ? undefined : minutes * 60_000 });
    } else {
      if (!values.enc) throw new Error('import-legacy needs --enc <the file made by mg-domain lock>');
      if (dir === '.') throw new Error('import-legacy needs --dir <an empty folder inside the vault> for the notes of the old file');
      result = await protect.importLegacyPart({ name, dir, enc: values.enc, password });
    }
    console.log(values.json ? JSON.stringify(result) : `${verb}: ${result.name}/${result.dir === '.' ? '' : result.dir} (${result.files} files)`);
    return;
  }
  const state = (() => {
    switch (verb) {
      case 'list': return lib.listVaults({});
      case 'add': return lib.addVault({ name: need('a name', a), folder: need('a folder', b), mode: values.mode });
      case 'remove': return lib.removeVault({ name: need('a name', a) });
      case 'on': return lib.setEnabled({ name: need('a name', a), enabled: true });
      case 'off': return lib.setEnabled({ name: need('a name', a), enabled: false });
      case 'set': return lib.defineSet({ name: need('a set name', a), vaults: need('the vault names, comma separated', b).split(',').map((s) => s.trim()).filter(Boolean) });
      case 'unset': return lib.dropSet({ name: need('a set name', a) });
      case 'use': return lib.useSet({ name: values.none ? null : need('a set name (or --none)', a) });
      default: throw new Error(`unknown vaults verb "${verb}" (list|add|remove|on|off|set|unset|use)`);
    }
  })();
  if (values.json) {
    console.log(JSON.stringify(state));
    return;
  }
  console.log(`vaults file: ${state.file}${state.exists ? '' : '  (does not exist yet)'}`);
  for (const v of state.vaults) console.log(`${v.enabled ? 'on ' : 'off'}  ${v.name}  ${v.path}  (${v.mode}${v.folderPresent ? '' : ', folder is not there'}${v.sets.length ? `; sets: ${v.sets.join(', ')}` : ''})`);
  const names = Object.keys(state.sets);
  if (names.length) console.log(`sets: ${names.map((n) => `${n}${n === state.activeSet ? ' (in use)' : ''} = ${state.sets[n].join(', ')}`).join('; ')}`);
}

// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 2, rot control): old one-off notes and replaced notes go to a hidden archive, by hand, preview first, and come back byte for byte.
async function pruneCmd(rest) {
  const { values } = parseArgs({ args: rest, options: { json: { type: 'boolean' }, days: { type: 'string' }, apply: { type: 'boolean' } } });
  const lib = await import('../../memory-core/archive.mjs');
  const days = values.days === undefined ? lib.DEFAULT_PRUNE_DAYS : Number(values.days);
  if (!Number.isInteger(days) || days < 1 || days > 36500) throw new Error('--days must be a whole number from 1 to 36500');
  const r = lib.prune(values.apply ? defaultVaultRoot() : lookVaultRoot(process.env, {}), { days, apply: Boolean(values.apply) });
  console.log(values.json ? JSON.stringify(r) : lib.pruneLines(r).join('\n'));
}

async function archiveCmd(rest) {
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: 'boolean' }, batch: { type: 'string' }, apply: { type: 'boolean' } } });
  const lib = await import('../../memory-core/archive.mjs');
  const [verb, target] = positionals;
  const root = defaultVaultRoot(); // the archive is in the first writable vault, where the engine writes
  if (verb === 'list') {
    const entries = lib.listArchived(root);
    console.log(values.json ? JSON.stringify({ entries }) : lib.archiveLines(entries).join('\n'));
  } else if (verb === 'restore') {
    const r = lib.restoreArchived(root, { path: target, batch: values.batch, apply: Boolean(values.apply) });
    console.log(values.json ? JSON.stringify(r) : lib.restoreLines(r).join('\n'));
  } else {
    throw new Error('usage: mg memory archive list | mg memory archive restore <archived path> | --batch <id> [--apply]');
  }
}

// plan 261212-engine-oss-launch (Phase 6): `mg memory serve` is the command a host (or the MCP Registry, as `npx -y memorygrid memory serve`) runs to start the memory server on stdin and stdout.
async function serve(rest) {
  process.argv.splice(2, process.argv.length, ...rest); // the server reads its own options from argv and must not see `memory serve`
  await import('../../memory-core/serve.mjs');
}

// plan-exempt — plans/261217-vectors-ux/plan.md (Phase 1, T2 to T4): `mg memory vectors` is a preview of where search by meaning stands; --apply downloads the model; --install lets it run `brew install ollama` (macOS with Homebrew only).
async function vectorsCmd(rest) {
  const { values } = parseArgs({ args: rest, options: { apply: { type: 'boolean' }, install: { type: 'boolean' }, light: { type: 'boolean' }, json: { type: 'boolean' } } });
  const { onPath } = await import('./setup.mjs');
  const config = readVaultConfig();
  const light = Boolean(values.light);
  const st = await vectors.vectorsState({ env: process.env, search: config?.search ?? {}, light, onPath: (n) => onPath(n), appExists: vectors.macAppExists });
  const platform = process.platform;
  const hasBrew = onPath('brew');
  if (values.json) { console.log(JSON.stringify({ state: st.state, model: st.model, url: st.url, installed: st.installed, light, platform, brew: hasBrew })); return; }
  if (!values.apply) {
    const preflight = light ? vectors.precheckLight({ file: config?.file, env: process.env }) : null;
    console.log(vectors.describeVectors(st, { platform, hasBrew, preflight }).join('\n'));
    if ((st.state !== 'ready' || st.needsSetting) && st.state !== 'disabled') console.log('\npreview: nothing was changed. Add --apply to do the next step.');
    return;
  }
  const r = await vectors.applyVectors(st, { install: Boolean(values.install), light, file: config?.file, env: process.env, platform, hasBrew, spawn: (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit' }), say: (l) => console.log(l) });
  if (!r.ok) process.exitCode = 1;
}

const SUBCOMMANDS = { status, init, vaults: vaultsCmd, connect, tools, serve, vectors: vectorsCmd, search: manual('search'), get: manual('get'), capture: manual('capture'), reindex: manual('reindex'), kg, hygiene, consolidate: consolidateCmd, dream: dreamCmd, import: importCmd, review: reviewCmd, conflicts: conflictsCmd, lesson: lessonCmd, sample: sampleCmd, skills, hook, 'agent-write': agentWriteCmd, prune: pruneCmd, archive: archiveCmd }; // plan-exempt — plans/261215-brain-map-2d/plan.md (Phase 6: `mg memory map` is removed). risk-approval: skipped — the owner sent "APPROVE: build 261215-brain-map-2d" in this session; the approval file records risk 🟢 because the plan was not yet visible from the checkout when it was typed, the plan says 🟡; a real approval file exists. plan-exempt — plans/261217-vectors-ux/plan.md (Phase 1): `vectors` is a new subcommand.

export async function runMemoryCommand(sub, rest = []) {
  const run = SUBCOMMANDS[sub];
  if (!run) throw new Error(`unknown memory subcommand "${sub}" (${Object.keys(SUBCOMMANDS).join('|')})`);
  await run(rest);
}
