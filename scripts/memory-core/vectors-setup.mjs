// plan-exempt — plans/261217-vectors-ux/plan.md (Phase 1, T2 to T4 and T7). living-docs-exempt — see the plan; the command is documented in docs/reference.md of the engine export.
//
// `mg memory vectors`: search by meaning is optional and needs Ollama and a model (bge-m3, about 1.2 GB; or, with --light, granite-embedding:278m, about 560 MB). This says where the person stands
// (four states) and, with --apply, does the part that is safe to do for them: it downloads the model through Ollama's own API. It installs Ollama itself only with --install, only on macOS with
// Homebrew (`brew install ollama`, nothing else). Everywhere else it prints the official route as text and never runs it: a `curl | sh` with `sudo` is not something this tool does on its own.
// With --light it also writes `search: model:` into the vaults file, the way vault-admin edits that file (YAML document, comments kept, a validated sibling file renamed), and never over a model the person chose.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { probeOllama, DEFAULT_MODEL } from './vaults.mjs';
import { readVaultConfig } from './vault-config.mjs';

export const DEFAULT_URL = 'http://127.0.0.1:11434';
/** The lighter choice: about half the size of bge-m3. Its similarity floor was measured (tier0/with-ollama.mjs MODELS), so a nonsense question still finds nothing. */
export const LIGHT_MODEL = 'granite-embedding:278m';
const SIZES = { [DEFAULT_MODEL]: 'about 1.2 GB', [LIGHT_MODEL]: 'about 560 MB' };
const sizeOf = (model) => SIZES[model] ?? 'size not measured';
const LINUX_LINE = 'curl -fsSL https://ollama.com/install.sh | sh';
// Measured 2026-12-17 on 99 real judged questions (plans/261217-vectors-ux/reports/model-comparison.md): MRR against keywords alone +0.075 for the light model, +0.098 for bge-m3; the two could not be told apart.
const LIGHT_NOTE = 'On 99 real questions it kept about three quarters of the gain of bge-m3 (MRR +0.075 against +0.098; with that many questions the two cannot be told apart).';

/** The reason texts of `resolveSemantic` that mean "Ollama or its model is not there yet" (an optional thing not set up), as opposed to a choice the person made. */
export const NOT_SET_UP = /^(Ollama is not reachable|model .+ is not pulled)/;

/** `{ state, model, url, installed, needsSetting }`. state: disabled | missing | stopped | model-missing | ready. `light` asks for the light model; `needsSetting` is true when the vaults file does not name it yet. Never throws. */
export async function vectorsState({ env = process.env, search = {}, light = false, probe = probeOllama, onPath = () => false, appExists = () => false } = {}) {
  const raw = env.MG_MEMORY_EMBED_MODEL !== undefined ? env.MG_MEMORY_EMBED_MODEL : search.model;
  const url = env.OLLAMA_URL || search.ollama_url || DEFAULT_URL;
  const model = light ? LIGHT_MODEL : (raw || DEFAULT_MODEL);
  const needsSetting = light && raw !== LIGHT_MODEL;
  const installed = Boolean(onPath('ollama') || appExists());
  if (raw === '' && !light) return { state: 'disabled', model, url, installed, needsSetting };
  const seen = await probe(url);
  if (!seen.reachable) return { state: installed ? 'stopped' : 'missing', model, url, installed, needsSetting };
  const has = seen.models.some((m) => m === model || m.startsWith(`${model}:`));
  return { state: has ? 'ready' : 'model-missing', model, url, installed: true, needsSetting };
}

/** What installing Ollama means on this machine: one command we may run (macOS with Homebrew), or text that is only printed. */
export function installRoute({ platform, hasBrew }) {
  if (platform === 'darwin' && hasBrew) {
    return { kind: 'brew', command: ['brew', 'install', 'ollama'], text: 'with Homebrew: brew install ollama   (or download the app from https://ollama.com/download)' };
  }
  if (platform === 'darwin') return { kind: 'manual', text: 'download the app from https://ollama.com/download, drag it to Applications and open it once' };
  if (platform === 'linux') return { kind: 'manual', text: `the official one-line install (it asks for sudo; this tool never runs it): ${LINUX_LINE}   (docs.ollama.com/linux)` };
  return { kind: 'manual', text: 'download Ollama from https://ollama.com/download (Windows is not a platform this project has tested)' };
}

/** What would change in the vaults file: `{ ok, changed, reason, doc, at }`. Reads only. */
function planSearchModel({ file, model }) {
  if (!file || !fs.existsSync(file)) return { ok: false, reason: 'there is no vaults file yet: run "memorygrid setup --apply" first (it makes ~/.config/memorygrid/vaults.yaml), then run this again' };
  const doc = YAML.parseDocument(fs.readFileSync(file, 'utf8'));
  if (doc.errors.length > 0) return { ok: false, reason: `${file} is not valid YAML (${doc.errors[0].message}); nothing was changed` };
  const current = doc.getIn(['search', 'model']);
  if (current === model) return { ok: true, changed: false, doc, at: file };
  if (current !== undefined && current !== null) return { ok: false, reason: `your vaults file (${file}) already names the model ${current} under search.model, and this tool does not replace a model you chose. Edit that line by hand (or remove it and run this again)` };
  return { ok: true, changed: true, doc, at: file };
}

/** Put `search: model: <model>` into the vaults file. Comments and order are kept; the new text is written to a sibling file, read back as a valid vaults file, then renamed over the old one. */
export function setSearchModel({ file, model }) {
  const plan = planSearchModel({ file, model });
  if (!plan.ok || !plan.changed) return plan.ok ? { ok: true, changed: false } : { ok: false, reason: plan.reason };
  plan.doc.setIn(['search', 'model'], model);
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp-${process.pid}`);
  fs.writeFileSync(tmp, String(plan.doc));
  try {
    readVaultConfig({ file: tmp });
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    return { ok: false, reason: `the setting would make the vaults file invalid (${String(e.message).split(tmp).join(file)}); nothing was changed` };
  }
  fs.renameSync(tmp, file);
  return { ok: true, changed: true };
}

/** Before --light pulls anything: could the setting be written afterwards? `{ ok, write, reason }`. The environment variable wins over the file, so it is never overridden. */
export function precheckLight({ file, env = process.env }) {
  if (env.MG_MEMORY_EMBED_MODEL !== undefined) {
    if (env.MG_MEMORY_EMBED_MODEL === LIGHT_MODEL) return { ok: true, write: false };
    return { ok: false, reason: `MG_MEMORY_EMBED_MODEL is set to "${env.MG_MEMORY_EMBED_MODEL}" in your environment and it wins over the vaults file, so --light could not take effect. Unset it (or set it to ${LIGHT_MODEL}) and run this again` };
  }
  const plan = planSearchModel({ file, model: LIGHT_MODEL });
  return plan.ok ? { ok: true, write: plan.changed } : { ok: false, reason: plan.reason };
}

/** The lines of the preview. */
export function describeVectors(st, { platform = process.platform, hasBrew = false, preflight = null } = {}) {
  const out = ['Keyword search is working now: you need nothing else to use MemoryGrid.'];
  const light = st.model === LIGHT_MODEL;
  if (st.state === 'ready' && !st.needsSetting) return [...out, `Search by meaning is on (model ${st.model}).`];
  out.push(`Search by meaning is optional: it finds a note even when your question shares no word with it. It needs Ollama and the model ${st.model} (${sizeOf(st.model)}).`);
  if (light) out.push(`  You asked for the lighter model: about half the size of ${DEFAULT_MODEL}. ${LIGHT_NOTE}`);
  else if (st.state !== 'disabled') out.push(`  Lighter choice: add --light for ${LIGHT_MODEL} (${sizeOf(LIGHT_MODEL)}). ${LIGHT_NOTE}`);
  if (preflight && !preflight.ok) out.push(`  Problem with --light: ${preflight.reason}.`);
  if (st.state === 'disabled') return [...out, 'It is switched off here: MG_MEMORY_EMBED_MODEL is set to an empty value. Remove it to use search by meaning.'];
  const route = installRoute({ platform, hasBrew });
  if (st.state === 'missing') {
    out.push('Ollama is not installed on this machine.', `  To install it: ${route.text}.`);
    if (route.kind === 'brew') out.push('  Or let this tool run that one command: memorygrid memory vectors --apply --install');
    out.push(`  Then run: memorygrid memory vectors${light ? ' --light' : ''} --apply   (it downloads the model)`);
  } else if (st.state === 'stopped') {
    out.push('Ollama is installed but not answering.', `  Start it (macOS: open the Ollama app, or "brew services start ollama"; Linux: "sudo systemctl start ollama" or "ollama serve"), then run: memorygrid memory vectors${light ? ' --light' : ''} --apply`);
  } else if (st.state === 'model-missing') {
    out.push(`Ollama is running. The model ${st.model} is not downloaded (${sizeOf(st.model)}).`, `  Run: memorygrid memory vectors${light ? ' --light' : ''} --apply   (it downloads the model; the progress is shown${light ? '; it then saves the model in your vaults file' : ''})`);
  } else {
    out.push(`Ollama is running and has ${st.model}, but your vaults file does not name it yet.`, '  Run: memorygrid memory vectors --light --apply   (it saves the model in your vaults file)');
  }
  return out;
}

/** One line for `mg memory status` when search by meaning is off only because Ollama or its model is not there yet; null for any other reason (a choice, a setting). */
export function optionalLine(semantic) {
  if (!semantic || semantic.on || !NOT_SET_UP.test(semantic.reason ?? '')) return null;
  return `  search by meaning: optional, not set up (${semantic.reason}). Keyword search is all you need to start; to add it, run: memorygrid memory vectors`;
}

/** Download a model through Ollama's own API. `onProgress({ percent, status })` is called for each step that has a size. Never throws. */
export async function pullModel({ url = DEFAULT_URL, model, fetchImpl = fetch, onProgress = () => {} }) {
  let res;
  try {
    res = await fetchImpl(`${url}/api/pull`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, stream: true }) });
  } catch (e) {
    return { ok: false, error: `Ollama is not reachable at ${url} (${e.message})` };
  }
  if (!res.ok) return { ok: false, error: `Ollama answered HTTP ${res.status} to the download of ${model}` };
  const decoder = new TextDecoder();
  let buffer = '';
  let last = null;
  const handle = (line) => {
    if (!line.trim()) return null;
    let j;
    try { j = JSON.parse(line); } catch { return null; }
    if (j.error) return { ok: false, error: String(j.error) };
    if (typeof j.total === 'number' && j.total > 0 && typeof j.completed === 'number') onProgress({ percent: Math.floor((j.completed / j.total) * 100), status: j.status });
    last = j.status ?? last;
    return null;
  };
  try {
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let i;
      while ((i = buffer.indexOf('\n')) >= 0) {
        const bad = handle(buffer.slice(0, i));
        buffer = buffer.slice(i + 1);
        if (bad) return bad;
      }
    }
    const bad = handle(buffer);
    if (bad) return bad;
  } catch (e) {
    return { ok: false, error: `the download was cut off (${e.message})` };
  }
  return last === 'success' ? { ok: true } : { ok: false, error: `the download did not finish (last status: ${last ?? 'none'})` };
}

/**
 * Do the part of the preview that is safe. Returns `{ ok, done, state }`: ok false only for a failure (exit code 1); done true when search by meaning is on at the end.
 * `spawn(cmd, args)` runs the one installer command; `say(line)` prints. `light` + `file` (the vaults file) + `env` are for --light.
 */
export async function applyVectors(st, { install = false, light = false, file, env = process.env, platform = process.platform, hasBrew = false, spawn, fetchImpl = fetch, probe = probeOllama, say = console.log } = {}) {
  let pre = { ok: true, write: false };
  if (light) {
    pre = precheckLight({ file, env });
    if (!pre.ok) { say(`--light was not applied and nothing was downloaded: ${pre.reason}.`); return { ok: false, done: false, state: st }; }
  }
  const saveSetting = () => {
    if (!light || !pre.write) return true;
    const w = setSearchModel({ file, model: LIGHT_MODEL });
    if (!w.ok) { say(`the model is downloaded but the setting was not saved: ${w.reason}`); return false; }
    say(`Saved search.model: ${LIGHT_MODEL} in ${file}.`);
    return true;
  };
  if (st.state === 'ready') {
    if (!saveSetting()) return { ok: false, done: false, state: st };
    say(`Search by meaning is on (model ${st.model}).`);
    return { ok: true, done: true, state: st };
  }
  if (st.state === 'disabled') { for (const l of describeVectors(st)) say(l); return { ok: true, done: false, state: st }; }
  if (st.state === 'missing') {
    const route = installRoute({ platform, hasBrew });
    if (install && route.kind === 'brew') {
      say(`running: ${route.command.join(' ')}`);
      const r = spawn(route.command[0], route.command.slice(1));
      if (r.status !== 0) { say(`the install did not finish (${route.command[0]} exited with ${r.status}). Nothing else was changed.`); return { ok: false, done: false, state: st }; }
      say(`Ollama is installed. Start it (open the Ollama app, or: brew services start ollama), then run: memorygrid memory vectors${light ? ' --light' : ''} --apply`);
      return { ok: true, done: false, state: st };
    }
    say('Ollama is not installed on this machine, and this command does not install it unless you ask.');
    say(`  To install it: ${route.text}.`);
    if (route.kind === 'brew') say('  Or let this tool run that one command: memorygrid memory vectors --apply --install');
    else if (install) say('  --install only runs the installer on macOS with Homebrew; here it is printed, not run.');
    return { ok: true, done: false, state: st };
  }
  if (st.state === 'stopped') {
    for (const l of describeVectors(st, { platform, hasBrew }).slice(1)) say(l);
    return { ok: true, done: false, state: st };
  }
  say(`Downloading ${st.model} through Ollama (${sizeOf(st.model)}); this can take a few minutes.`);
  let bucket = -1;
  const r = await pullModel({ url: st.url, model: st.model, fetchImpl, onProgress: ({ percent }) => { const b = Math.floor(percent / 10); if (b !== bucket || percent === 100) { bucket = b; say(`  ${percent}%`); } } });
  if (!r.ok) { say(`the download failed: ${r.error}`); return { ok: false, done: false, state: st }; }
  const seen = await probe(st.url);
  const has = seen.reachable && seen.models.some((m) => m === st.model || m.startsWith(`${st.model}:`));
  if (!has) { say(`the download ended but Ollama does not list ${st.model} yet; run: memorygrid memory vectors${light ? ' --light' : ''}`); return { ok: false, done: false, state: st }; }
  if (!saveSetting()) return { ok: false, done: false, state: st };
  say(`Search by meaning is on (model ${st.model}). The memory server builds the vectors in the background the next time it starts; "memorygrid memory reindex" does it now.`);
  return { ok: true, done: true, state: { ...st, state: 'ready' } };
}

/** Is the macOS app of Ollama installed? */
export const macAppExists = () => process.platform === 'darwin' && fs.existsSync('/Applications/Ollama.app');
