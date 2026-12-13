// plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 4, approved: APPROVE: build ms-261203-brain-presets)
// living-docs-exempt — mg-cli entry point; behaviour is in docs/features/memory/brain-presets/feature.md.
//
// mg features list [--for <field>] [--scope core|preset|user] [--layer core|extra] [--status <s>] [--preset <id>] [--unmanaged] [--json]
// mg features show <id> [--json]
// mg features add <id> --scaffold            a feature of your own, in ~/.config/memorygrid/features/<id>/ (never inside the checkout)
// mg features eval <id> [--run] [--runs N]   without --run it only shows what would run and the threshold
// All take --root=<repository> and --home=<folder> (defaults: this checkout and your home). A subcommand is looked up in COMMANDS (a repo rule: no chains of if/else on a name).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import YAML from 'yaml';
import { loadCatalog, filterRows, userFeaturesDir, REPO_ROOT } from '../../brain/catalog.mjs';
import { validateFeature, isId } from '../../brain/schema.mjs';
import { runEval } from '../../brain/eval.mjs';
import { checkAll, writeAll } from '../../brain/notes.mjs';

const OPTIONS = { for: { type: 'string' }, scope: { type: 'string' }, layer: { type: 'string' }, status: { type: 'string' }, preset: { type: 'string' }, unmanaged: { type: 'boolean' }, json: { type: 'boolean' }, scaffold: { type: 'boolean' }, run: { type: 'boolean' }, runs: { type: 'string' }, root: { type: 'string' }, home: { type: 'string' }, name: { type: 'string' }, plain: { type: 'string' }, job: { type: 'string', multiple: true }, audience: { type: 'string', multiple: true }, write: { type: 'boolean' }, check: { type: 'boolean' } };
const pad = (s, n) => String(s ?? '').padEnd(n);

const ctx = (values) => ({ root: values.root ? path.resolve(values.root) : REPO_ROOT, home: values.home ? path.resolve(values.home) : os.homedir() });

function list([], values) {
  const { root, home } = ctx(values);
  const catalog = loadCatalog({ root, home });
  const rows = filterRows(catalog.rows, { audience: values.for, scope: values.scope, layer: values.layer, status: values.status, preset: values.preset, unmanaged: values.unmanaged });
  if (values.json) return console.log(JSON.stringify({ schema: 1, features: rows, problems: catalog.problems }, null, 2)); // an object, never a bare array: the app's server only passes an object through
  for (const r of rows) console.log(`${pad(r.id, 36)} ${pad(r.scope, 7)} ${pad(r.layer, 6)} ${pad(r.status, 9)} ${pad(r.audience.join(','), 22)} ${r.name}${r.unmanaged ? '  (chưa khai báo)' : ''}`);
  console.log(`${rows.length} feature(s)${catalog.problems.length ? `; ${catalog.problems.length} declaration(s) refused (run: node scripts/brain/check.mjs)` : ''}`);
}

function show([id], values) {
  if (!id) throw new Error('usage: mg features show <id> [--json]');
  const { root, home } = ctx(values);
  const catalog = loadCatalog({ root, home });
  const f = catalog.features.find((x) => x.id === id);
  if (!f) throw new Error(`no feature named "${id}"`);
  const row = catalog.rows.find((r) => r.id === id);
  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 49, T137): the core features of an engine come from engine-features.json and have no folder or file; `dir` was then null and path.relative threw, so the detail of every engine feature failed (found by the parity test of the screen tools in the exported tree)
  const out = { ...f, presets: row.presets, dir: f.dir ? path.relative(root, f.dir) || '.' : null, file: f.file ? path.relative(root, f.file) : null };
  if (values.json) return console.log(JSON.stringify(out, null, 2));
  console.log(`${out.name} (${out.id})\n  ${out.plain}\n  scope ${out.scope}, layer ${out.layer}, status ${out.status}, implementation ${out.implementation}\n  audience: ${out.audience.join(', ') || '-'}\n  jobs: ${out.jobs.join('; ') || '-'}\n  requires: ${out.requires.join(', ') || '-'}\n  in presets: ${out.layer === 'core' ? 'always on' : out.presets.join(', ') || 'none'}\n  declared in: ${out.file ?? '(not declared)'}`);
}

function add([id], values) {
  if (!id || !values.scaffold) throw new Error('usage: mg features add <id> --scaffold  (writes a feature of your own to ~/.config/memorygrid/features/<id>/feature.yaml)');
  if (!isId(id)) throw new Error(`"${id}" is not a valid id: 3 to 64 characters of lower-case letters, digits and hyphens`);
  const { root, home } = ctx(values);
  const catalog = loadCatalog({ root, home });
  const held = catalog.features.find((f) => f.id === id);
  if (held) throw new Error(`a feature "${id}" already exists (${held.scope}${held.file ? `, ${held.scope === 'user' ? held.file : path.relative(root, held.file)}` : ''}); pick another id`);
  const dir = path.join(userFeaturesDir(home), id);
  const data = {
    id,
    name: values.name ?? id,
    plain: values.plain ?? 'Say in one plain sentence what this does for a person.',
    jobs: values.job ?? [],
    layer: 'extra',
    audience: values.audience ?? ['everyone'],
    status: 'draft',
  };
  const checked = validateFeature(data, `${id}/feature.yaml`);
  if (!checked.ok) throw new Error(checked.errors.join('; '));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'feature.yaml'), `# A feature of your own (scope user): nothing in the repository, nothing to approve. Edit the sentence, the jobs and the audience.\n${YAML.stringify(data, { lineWidth: 0 })}`);
  if (values.json) return console.log(JSON.stringify({ id, file: path.join(dir, 'feature.yaml') }));
  console.log(`wrote ${path.join(dir, 'feature.yaml')}\nIt is listed by: mg features list --scope user`);
}

function evaluate([id], values) {
  if (!id) throw new Error('usage: mg features eval <id> [--run] [--runs N]');
  const { root, home } = ctx(values);
  const catalog = loadCatalog({ root, home });
  const feature = catalog.features.find((f) => f.id === id);
  if (!feature) throw new Error(`no feature named "${id}"`);
  const runs = values.runs === undefined ? 5 : Number(values.runs);
  const r = runEval({ feature, root, run: Boolean(values.run), runs });
  if (r.refused) throw new Error(r.refused);
  if (values.json) {
    console.log(JSON.stringify({ plan: r.plan, entry: r.entry, verdict: r.verdict }, null, 2));
  } else if (!values.run) {
    console.log(`Would run ${r.plan.runs} time(s) in ${r.plan.cwd}:\n  ${r.plan.command}\nthreshold: ${r.plan.threshold.value} (set ${r.plan.threshold.set_at}); a mean below it fails.\nNot run: it needs --run (you approve running this command).`);
  } else {
    const e = r.entry;
    console.log(`${id}: ${r.verdict}  mean ${e.mean === null ? '-' : e.mean.toFixed(4)}${e.ci95 ? ` (95% ${e.ci95[0].toFixed(4)} to ${e.ci95[1].toFixed(4)})` : ''}, ${e.valid}/${e.runs} valid run(s), threshold ${e.threshold.value}\nlogged in ${path.relative(root, path.join(feature.dir, 'evals.jsonl'))}`);
  }
  if (values.run && !r.ok) process.exitCode = 1;
}

/** The notes, FEATURES.md and the engine README section, generated from the feature.yaml files. Without a flag it only says what is out of date. */
function notes(_positionals, values) {
  const { root } = ctx(values);
  if (!fs.existsSync(path.join(root, 'docs', 'features'))) throw new Error(`"mg features notes" generates documents from the feature declarations of the MemoryGrid source repository; ${root} has no docs/features folder (an engine does not)`);
  if (values.write && values.check) throw new Error('use --write or --check, not both');
  if (values.write) {
    const r = writeAll(root);
    console.log(values.json ? JSON.stringify(r) : `wrote ${r.changed} of ${r.total} generated file(s)${r.removed ? `, removed ${r.removed} note(s) of features that no longer exist` : ''}`);
    return;
  }
  const r = checkAll(root);
  if (values.json) console.log(JSON.stringify(r, null, 2));
  else if (r.stale.length === 0 && r.orphans.length === 0) console.log(`${r.total} generated file(s) are up to date`);
  else console.log(`out of date: ${r.stale.length} file(s)${r.stale.length ? ` (${r.stale.slice(0, 5).join(', ')}${r.stale.length > 5 ? ', ...' : ''})` : ''}, ${r.orphans.length} orphan note(s)\nrun: mg features notes --write`);
  if (values.check && (r.stale.length > 0 || r.orphans.length > 0)) process.exitCode = 1;
}

const COMMANDS = { list, show, add, eval: evaluate, notes };

export async function runFeaturesCommand(sub, rest) {
  const command = Object.hasOwn(COMMANDS, sub) ? COMMANDS[sub] : null;
  if (!command) throw new Error(`unknown "mg features" subcommand: ${sub} (known: ${Object.keys(COMMANDS).join(', ')})`);
  const { positionals, values } = parseArgs({ args: rest, allowPositionals: true, options: OPTIONS });
  command(positionals, values);
}
