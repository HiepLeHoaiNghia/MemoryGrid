// plan-exempt — plans/261217-vectors-ux/plan.md (Phase 1, T2 to T4). living-docs-exempt — test of `mg memory vectors`.
//
// Search by meaning is optional and needs Ollama. These tests use no real Ollama and install nothing: a fake probe, a fake HTTP server for `/api/pull`, and a fake `spawn` that records what would have run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { vectorsState, installRoute, describeVectors, pullModel, applyVectors, LIGHT_MODEL, setSearchModel } from '../vectors-setup.mjs';
import { MODELS } from '../tier0/with-ollama.mjs';
import { readVaultConfig } from '../vault-config.mjs';

const MODEL = 'bge-m3';
const up = (models = []) => async () => ({ reachable: true, models });
const down = async () => ({ reachable: false, models: [] });

test('T2 four states: no Ollama on this machine, installed but not answering, answering without the model, ready', async () => {
  const none = await vectorsState({ env: {}, probe: down, onPath: () => false, appExists: () => false });
  assert.equal(none.state, 'missing');
  const cli = await vectorsState({ env: {}, probe: down, onPath: (n) => n === 'ollama', appExists: () => false });
  assert.equal(cli.state, 'stopped', 'the command is on PATH but the server does not answer');
  const app = await vectorsState({ env: {}, probe: down, onPath: () => false, appExists: () => true });
  assert.equal(app.state, 'stopped', 'the macOS app is installed but not running');
  const noModel = await vectorsState({ env: {}, probe: up(['llama3:8b']), onPath: () => true, appExists: () => false });
  assert.equal(noModel.state, 'model-missing');
  assert.equal(noModel.model, MODEL);
  const ready = await vectorsState({ env: {}, probe: up([`${MODEL}:latest`]), onPath: () => true, appExists: () => false });
  assert.equal(ready.state, 'ready');
});

test('T2 a model named by the person (MG_MEMORY_EMBED_MODEL) is the one that is checked', async () => {
  const s = await vectorsState({ env: { MG_MEMORY_EMBED_MODEL: 'embeddinggemma' }, probe: up(['embeddinggemma:latest']), onPath: () => true, appExists: () => false });
  assert.equal(s.model, 'embeddinggemma');
  assert.equal(s.state, 'ready');
});

test('T4 the install route: Homebrew on macOS runs one command; anything else is text that is never run', () => {
  const brew = installRoute({ platform: 'darwin', hasBrew: true });
  assert.equal(brew.kind, 'brew');
  assert.deepEqual(brew.command, ['brew', 'install', 'ollama']);
  const mac = installRoute({ platform: 'darwin', hasBrew: false });
  assert.equal(mac.kind, 'manual');
  assert.equal(mac.command, undefined);
  assert.match(mac.text, /https:\/\/ollama\.com\/download/);
  const linux = installRoute({ platform: 'linux', hasBrew: true });
  assert.equal(linux.kind, 'manual', 'on Linux nothing is run, even when Homebrew exists');
  assert.equal(linux.command, undefined);
  assert.match(linux.text, /curl -fsSL https:\/\/ollama\.com\/install\.sh \| sh/);
  assert.match(linux.text, /docs\.ollama\.com\/linux/);
});

test('the preview says the state in plain words, that keyword search already works, the size, and changes nothing', async () => {
  const s = await vectorsState({ env: {}, probe: down, onPath: () => false, appExists: () => false });
  const text = describeVectors(s, { platform: 'darwin', hasBrew: true }).join('\n');
  assert.match(text, /keyword search is working/i);
  assert.match(text, /optional/i);
  assert.match(text, /1\.2 GB/);
  assert.match(text, /brew install ollama/);
  assert.match(text, /--install/, 'it says which flag lets the tool run the installer');
  const ready = await vectorsState({ env: {}, probe: up([`${MODEL}:latest`]), onPath: () => true, appExists: () => false });
  assert.match(describeVectors(ready, { platform: 'darwin', hasBrew: true }).join('\n'), /search by meaning is on/i);
});

function fakeOllama(lines, { status = 200 } = {}) {
  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/api/pull') {
      res.writeHead(status, { 'Content-Type': 'application/x-ndjson' });
      for (const l of lines) res.write(`${JSON.stringify(l)}\n`);
      res.end();
    } else { res.writeHead(404); res.end(); }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

test('T3 pull: progress comes out as percentages and the pull ends ok', async () => {
  const o = await fakeOllama([{ status: 'pulling manifest' }, { status: 'pulling aaa', total: 1000, completed: 250 }, { status: 'pulling aaa', total: 1000, completed: 1000 }, { status: 'success' }]);
  try {
    const seen = [];
    const r = await pullModel({ url: o.url, model: MODEL, onProgress: (p) => seen.push(p) });
    assert.equal(r.ok, true);
    assert.ok(seen.some((p) => p.percent === 25), `a 25% step: ${JSON.stringify(seen)}`);
    assert.ok(seen.some((p) => p.percent === 100));
  } finally { o.close(); }
});

test('T3 pull: an error line of Ollama stops it with that error, and a refused request too', async () => {
  const bad = await fakeOllama([{ status: 'pulling manifest' }, { error: 'pull model manifest: file does not exist' }]);
  try {
    const r = await pullModel({ url: bad.url, model: 'nope', onProgress: () => {} });
    assert.equal(r.ok, false);
    assert.match(r.error, /file does not exist/);
  } finally { bad.close(); }
  const refused = await fakeOllama([], { status: 500 });
  try {
    const r = await pullModel({ url: refused.url, model: MODEL, onProgress: () => {} });
    assert.equal(r.ok, false);
    assert.match(r.error, /500/);
  } finally { refused.close(); }
});

test('T4 apply without --install never runs an installer; with --install on macOS with Homebrew it runs `brew install ollama` and nothing else', async () => {
  const calls = [];
  const spawn = (cmd, args) => { calls.push([cmd, ...args]); return { status: 0 }; };
  const missing = await vectorsState({ env: {}, probe: down, onPath: () => false, appExists: () => false });
  const said = [];
  await applyVectors(missing, { install: false, platform: 'darwin', hasBrew: true, spawn, say: (l) => said.push(l) });
  assert.deepEqual(calls, [], 'no flag, no installer');
  assert.match(said.join('\n'), /--install/);
  await applyVectors(missing, { install: true, platform: 'darwin', hasBrew: true, spawn, say: (l) => said.push(l) });
  assert.deepEqual(calls, [['brew', 'install', 'ollama']]);
  calls.length = 0;
  await applyVectors(missing, { install: true, platform: 'linux', hasBrew: true, spawn, say: () => {} });
  assert.deepEqual(calls, [], 'on Linux --install still runs nothing: the official command is printed');
});

test('T4 a failing install is reported as failed, not as done', async () => {
  const missing = await vectorsState({ env: {}, probe: down, onPath: () => false, appExists: () => false });
  const said = [];
  const r = await applyVectors(missing, { install: true, platform: 'darwin', hasBrew: true, spawn: () => ({ status: 1 }), say: (l) => said.push(l) });
  assert.equal(r.ok, false);
  assert.match(said.join('\n'), /did not finish|failed/i);
});

// plan-exempt — plans/261217-vectors-ux/plan.md (Phase 1, T7): --light writes the lighter model into the vaults file, carefully.
const tmpFile = (text) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-searchmodel-'));
  const f = path.join(d, 'vaults.yaml');
  if (text !== null) fs.writeFileSync(f, text);
  return { d, f, read: () => fs.readFileSync(f, 'utf8'), done: () => fs.rmSync(d, { recursive: true, force: true }) };
};
const BASE = '# my notes, my file\nvaults:\n  - name: mynotes   # the work folder\n    path: /tmp\n';

test('T7 the light model is one whose similarity floor was measured, so a nonsense question still finds nothing', () => {
  assert.equal(LIGHT_MODEL, 'granite-embedding:278m');
  assert.ok(MODELS[LIGHT_MODEL]?.minScore > 0, 'a measured floor exists for the light model');
});

test('T7 setSearchModel adds the model, keeps every comment, and the vaults read back as they were; the result is a valid vaults file', () => {
  const t = tmpFile(BASE);
  try {
    const before = readVaultConfig({ file: t.f }).vaults.map((v) => [v.name, v.path]);
    const r = setSearchModel({ file: t.f, model: LIGHT_MODEL });
    assert.deepEqual({ ok: r.ok, changed: r.changed }, { ok: true, changed: true });
    const text = t.read();
    for (const comment of ['# my notes, my file', '# the work folder']) assert.ok(text.includes(comment), `kept: ${comment}`);
    const after = readVaultConfig({ file: t.f });
    assert.deepEqual(after.vaults.map((v) => [v.name, v.path]), before);
    assert.equal(after.search.model, LIGHT_MODEL);
  } finally { t.done(); }
});

test('T7 setSearchModel adds the model next to the other keys of an existing search block', () => {
  const t = tmpFile(`${BASE}search:\n  mode: hybrid   # keep\n`);
  try {
    const r = setSearchModel({ file: t.f, model: LIGHT_MODEL });
    assert.equal(r.changed, true);
    const cfg = readVaultConfig({ file: t.f }).search;
    assert.equal(cfg.mode, 'hybrid');
    assert.equal(cfg.model, LIGHT_MODEL);
    assert.match(t.read(), /# keep/);
  } finally { t.done(); }
});

test('T7 setSearchModel does nothing when the file already names that model, and never replaces another model the person chose', () => {
  const same = tmpFile(`${BASE}search:\n  model: ${LIGHT_MODEL}\n`);
  const other = tmpFile(`${BASE}search:\n  model: bge-m3\n`);
  try {
    const before = same.read();
    const a = setSearchModel({ file: same.f, model: LIGHT_MODEL });
    assert.deepEqual({ ok: a.ok, changed: a.changed }, { ok: true, changed: false });
    assert.equal(same.read(), before);
    const beforeOther = other.read();
    const b = setSearchModel({ file: other.f, model: LIGHT_MODEL });
    assert.equal(b.ok, false);
    assert.match(b.reason, /bge-m3/);
    assert.equal(other.read(), beforeOther, 'the file is untouched');
  } finally { same.done(); other.done(); }
});

test('T7 setSearchModel with no vaults file says so and creates nothing; a file that is not valid YAML is left alone', () => {
  const none = tmpFile(null);
  const broken = tmpFile('vaults: [unclosed\n');
  try {
    const a = setSearchModel({ file: none.f, model: LIGHT_MODEL });
    assert.equal(a.ok, false);
    assert.match(a.reason, /memorygrid setup/);
    assert.equal(fs.existsSync(none.f), false);
    const before = broken.read();
    const b = setSearchModel({ file: broken.f, model: LIGHT_MODEL });
    assert.equal(b.ok, false);
    assert.equal(broken.read(), before);
  } finally { none.done(); broken.done(); }
});
