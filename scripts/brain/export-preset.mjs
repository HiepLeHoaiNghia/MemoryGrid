// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 22, threshold T50); first written under plans/ms-261203-brain-presets/plan.md (Phase 4, approved: APPROVE: build ms-261203-brain-presets)
// living-docs-exempt — behaviour is in scripts/brain/FORMAT.md
// Export a brain preset to a folder of its own, to share it, in the layout of FORMAT.md (version 1):
//   brain-preset.yaml, features/<id>/feature.yaml (+ feature.md, + the files it declares), NOT-SHIPPED.md.
// The preset is flattened: it names every non-core feature it needs, and has no `extends`, so the folder means the same on a machine that has none of your other presets. The core features
// are the engine and are not shipped. Everything is built in a scratch folder and goes through the leak gate BEFORE anything is written to the destination, so a refusal leaves the
// destination as it was. A feature that declares no `files` has only its description to share; they are listed in NOT-SHIPPED.md so that nobody takes the folder for more than it is.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { resolveBrain } from './resolver.mjs';
import { leakGate, readText } from './leak-gate.mjs';
import { SCHEMA_VERSION } from './schema.mjs';

/** What an export may hold, so that what one machine writes another machine accepts (the same limits as the import). */
export const MAX_FILES = 200;
export const MAX_TOTAL_BYTES = 5_000_000;

const SKIP = new Set(['node_modules', '.git', '.worktrees']);
const toPosix = (p) => p.split(path.sep).join('/');

/** Every regular file below `abs` (or `abs` itself), as paths relative to `base`. A symbolic link is refused: an export never follows a link out of the folder it was asked to read. */
function filesBelow(base, rel) {
  const out = [];
  const go = (abs) => {
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink()) throw new Error(`${toPosix(path.relative(base, abs))} is a symbolic link; an export does not follow links`);
    if (st.isDirectory()) {
      for (const e of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) if (!SKIP.has(e.name)) go(path.join(abs, e.name));
    } else if (st.isFile()) out.push(toPosix(path.relative(base, abs)));
  };
  go(path.join(base, rel));
  return out;
}

const refusal = (refused, extra = {}) => ({ ok: false, refused, violations: [], shipped: [], notShipped: [], ...extra });

/** The fields FORMAT.md names, from a checked feature; `files` are given already relative to the feature's own folder. */
function declaration(f, files) {
  const out = { schema: SCHEMA_VERSION, id: f.id, name: f.name, plain: f.plain };
  if (f.plain_en) out.plain_en = f.plain_en;
  out.layer = 'extra';
  if (f.audience.length) out.audience = f.audience;
  if (f.jobs.length) out.jobs = f.jobs;
  if (f.requires.length) out.requires = f.requires;
  const provides = Object.fromEntries(Object.entries(f.provides).filter(([, v]) => v.length));
  if (Object.keys(provides).length) out.provides = provides;
  if (files.length) out.files = files;
  out.implementation = f.implementation;
  out.status = f.status;
  if (f.eval) out.eval = f.eval;
  return out;
}

/**
 * Exports preset `presetId`. `catalog` is { features, presets }. Returns { ok, refused, violations, shipped, notShipped }.
 * `dest` must not exist or be an empty folder. With an empty deny list the export is refused unless `allowEmptyDeny` is set: "no violations" would prove nothing.
 */
export function exportPreset({ catalog, presetId, dest, home, denyNames, allowEmptyDeny = false }) {
  const preset = catalog.presets.find((p) => p.id === presetId);
  if (!preset) return refusal(`brain preset "${presetId}" does not exist`);
  const brain = resolveBrain({ features: catalog.features, presets: catalog.presets, loaded: [presetId] });
  if (!brain.ok) return refusal(brain.errors.join('; '));
  if (denyNames.length === 0 && !allowEmptyDeny) return refusal('the deny-name list is empty: with no names to block the leak gate proves nothing (fill it, or pass --allow-empty-deny)');
  if (fs.existsSync(dest) && (!fs.statSync(dest).isDirectory() || fs.readdirSync(dest).length > 0)) return refusal(`${dest} exists and is not an empty folder`);

  const shipping = brain.features.filter((f) => f.scope !== 'core');
  const stage = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-export-'));
  try {
    const written = new Map(); // relative path in the folder -> true
    const put = (rel, content) => {
      fs.mkdirSync(path.dirname(path.join(stage, rel)), { recursive: true });
      fs.writeFileSync(path.join(stage, rel), content);
      written.set(rel, true);
    };
    const notShipped = [];
    for (const f of shipping) {
      const own = `features/${f.id}`;
      const declared = [];
      for (const entry of f.files) {
        const target = path.join(f.base, entry);
        if (!fs.existsSync(target)) return refusal(`feature "${f.id}" declares the file ${entry}, which does not exist`);
        let below;
        try {
          below = filesBelow(f.base, entry);
        } catch (err) {
          return refusal(`feature "${f.id}": ${err.message}`);
        }
        // a feature of the repository names files from the repository root; in the folder they live under the feature's own folder
        const inFolder = f.scope === 'user' ? entry : `files/${entry}`;
        declared.push(inFolder);
        for (const r of below) {
          const to = f.scope === 'user' ? r : `files/${r}`;
          put(`${own}/${to}`, fs.readFileSync(path.join(f.base, r)));
        }
      }
      if (f.files.length === 0) notShipped.push(f);
      put(`${own}/feature.yaml`, YAML.stringify(declaration(f, declared), { lineWidth: 0 }));
      const doc = path.join(f.dir, 'feature.md');
      if (fs.existsSync(doc) && fs.lstatSync(doc).isFile()) put(`${own}/feature.md`, fs.readFileSync(doc));
    }
    put('brain-preset.yaml', YAML.stringify({ schema: SCHEMA_VERSION, id: preset.id, name: preset.name, ...(preset.description ? { description: preset.description } : {}), features: shipping.map((f) => f.id) }, { lineWidth: 0 }));
    const core = brain.features.filter((f) => f.scope === 'core').map((f) => f.id);
    put('NOT-SHIPPED.md', [
      `# Brain preset "${presetId}": what this folder holds and what it does not`,
      '',
      `It holds the declarations (feature.yaml, brain-preset.yaml) and the documents of ${shipping.length} feature(s), and the files they declare. It needs an engine that has the core features: ${core.join(', ')}.`,
      '',
      notShipped.length ? `## Only a description, no code to share yet (${notShipped.length})\n\n${notShipped.map((f) => `- ${f.id}: ${f.name}`).join('\n')}` : '## Every feature declares its files.',
      '',
    ].join('\n'));

    const list = [...written.keys()].sort().map((rel) => ({ rel, from: rel }));
    if (list.length > MAX_FILES) return refusal(`the folder would hold ${list.length} files; a preset may hold at most ${MAX_FILES}`);
    const total = list.reduce((n, { rel }) => n + fs.statSync(path.join(stage, rel)).size, 0);
    if (total > MAX_TOTAL_BYTES) return refusal(`the folder would hold ${total} bytes; a preset may hold at most ${MAX_TOTAL_BYTES}`);
    const unreadable = list.filter(({ rel }) => readText(path.join(stage, rel)) === null).map((l) => l.rel);
    if (unreadable.length) return refusal(`the leak gate cannot read ${unreadable.join(', ')} as text (binary, or over 5 MB), so it cannot vouch for it; take it out of the feature's files`);
    const violations = leakGate(stage, list, { home, denyNames });
    if (violations.length) return refusal(`the leak gate refused ${violations.length} file(s): ${violations.map((v) => `${v.rel} (${v.rule})`).join(', ')}`, { violations });

    fs.mkdirSync(dest, { recursive: true });
    for (const { rel } of list) {
      fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true });
      fs.copyFileSync(path.join(stage, rel), path.join(dest, rel));
    }
    return { ok: true, refused: null, violations: [], shipped: list.map((l) => l.rel), notShipped: notShipped.map((f) => f.id) };
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}
