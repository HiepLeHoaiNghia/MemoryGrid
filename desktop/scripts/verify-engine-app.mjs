#!/usr/bin/env node
// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 6, "final check of the engine app", layer L2). living-docs-exempt — a verification script, not a feature.
//
// Starts the BUILT engine app (default /Applications/MemoryGrid Engine.app) on port 4060 with a temporary HOME and checks every row of engine-app-checklist.mjs that a script can check:
// the reads, the refusals (no vault, foreign Origin, `..`, absolute paths, bad JSON), every write as preview, apply and undo with the folder compared before and after,
// the routes the engine app must NOT serve, and a clean quit. It never touches port 4050 (the private app) and never the real HOME.
//
//   node desktop/scripts/verify-engine-app.mjs [--app "/path/MemoryGrid Engine.app"] [--report out.json] [--keep-home]
//
// Exit code 0 when no row failed, 1 when one did, 2 when the script could not start (the port is taken, the app is missing).

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROUTES, TABS } from './engine-app-checklist.mjs';

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i < 0 ? undefined : (args[i + 1] ?? true); };
const APP = flag('--app') || '/Applications/MemoryGrid Engine.app';
const PORT = 4060;
const BASE = `http://127.0.0.1:${PORT}`;
// A text that looks like a GitHub token, made at run time so no file of this repository holds one.
const FAKE_KEY = ['ghp', 'abcdefghijklmnopqrstuvwxyz0123456789ab'].join('_');
if (process.env.MG_VERIFY_PORT && Number(process.env.MG_VERIFY_PORT) !== PORT) { console.error(`refused: this script only talks to port ${PORT}, the engine app. 4050 is the private app.`); process.exit(2); }

const results = []; // { id, row, status: pass|fail, detail }
const covered = new Set();
let HOME = '';

function rec(row, id, ok, detail = '') {
  const good = Boolean(ok);
  if (row) covered.add(row);
  results.push({ id, row, status: good ? 'pass' : 'fail', detail: String(detail).slice(0, 300) });
  console.log(`${good ? 'PASS' : 'FAIL'}  ${id}${good || !detail ? '' : ' — ' + String(detail).slice(0, 200)}`);
  return good;
}

async function api(method, p, { query, body, headers = {}, raw } = {}) {
  const url = new URL(BASE + p);
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
  const init = { method, headers: { ...headers }, signal: AbortSignal.timeout(90000) };
  if (raw !== undefined) { init.body = raw; init.headers['content-type'] = 'application/json'; }
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  const res = await fetch(url, init);
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}

const portOpen = () => new Promise((resolve) => { const s = net.connect(PORT, '127.0.0.1'); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A fingerprint of a folder: every file path with the hash of its content and its mtime in seconds (a renewal only touches the time). `logs/` (the audit log the vault writes) and `.mg` are left out. */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== '.mg' && !(d === dir && e.name === 'logs')) walk(p); continue; }
      out[path.relative(dir, p)] = `${crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex')}:${Math.floor(fs.statSync(p).mtimeMs / 1000)}`;
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}
/** The audit log a vault keeps of its refusals; a secret must never be copied into it. */
function auditLog(dir) { const f = path.join(dir, 'logs', 'policy-audit.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const diffKeys = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
const is4xx = (a) => a.status >= 400 && a.status < 500;

async function main() {
  const bin = path.join(APP, 'Contents', 'MacOS', 'memorygrid-desktop');
  if (!fs.existsSync(bin)) { console.error(`the app is not at ${APP}`); process.exit(2); }
  if (await portOpen()) { console.error(`port ${PORT} is taken: quit the engine app that runs there first (the script starts its own copy)`); process.exit(2); }
  const version = spawnSync('defaults', ['read', path.join(APP, 'Contents', 'Info.plist'), 'CFBundleShortVersionString'], { encoding: 'utf8' }).stdout.trim();
  HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-verify-home-'));
  const realCfg = path.join(os.homedir(), '.config', 'memorygrid');
  const realBefore = fs.existsSync(realCfg) ? fs.statSync(realCfg).mtimeMs : null;
  console.log(`app ${APP} (${version}), HOME ${HOME}\n`);

  const child = spawn(bin, [], { env: { PATH: process.env.PATH, HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { await sleep(250); try { up = (await api('GET', '/api/health')).status === 200; } catch { /* waiting */ } }
  if (!rec('/api/health', 'the app starts and answers /api/health within 15 s', up, log.slice(-200))) { child.kill(); process.exit(1); }

  try { await checks(version); } catch (e) { rec(null, 'the script itself did not crash', false, e.stack); }

  child.kill('SIGTERM');
  let closed = false; for (let i = 0; i < 20 && !closed; i++) { await sleep(250); closed = !(await portOpen()); }
  rec(null, 'SIGTERM closes the port within 5 s', closed);
  await sleep(500);
  const left = spawnSync('pgrep', ['-f', HOME], { encoding: 'utf8' }).stdout.trim();
  rec(null, 'no process of this run is left after the quit', left === '', left);
  const realAfter = fs.existsSync(realCfg) ? fs.statSync(realCfg).mtimeMs : null;
  rec(null, 'the real ~/.config/memorygrid was not touched', realBefore === realAfter, `${realBefore} -> ${realAfter}`);

  finish(version);
}

async function checks(version) {
  // ---- identity -------------------------------------------------------------------------------------------------
  const health = await api('GET', '/api/health');
  rec('/api/health', 'health: ok, port 4060, mcp ready, version of the Info.plist', health.json?.status === 'ok' && health.json?.port === PORT && health.json?.mcp === 'ready' && health.json?.version === version, JSON.stringify(health.json));
  const caps = await api('GET', '/api/capabilities');
  rec('/api/capabilities', 'capabilities: edition engine, the tabs of the checklist in the same order', caps.json?.edition === 'engine' && same(caps.json?.tabs, Object.keys(TABS)), JSON.stringify(caps.json?.tabs));
  rec('/api/capabilities', 'capabilities: parts setup, preset-share, open-external', same([...(caps.json?.parts || [])].sort(), ['open-external', 'preset-share', 'setup']), JSON.stringify(caps.json?.parts));

  // ---- routes the engine app must not serve ----------------------------------------------------------------------
  for (const r of ROUTES.filter((x) => !x.engine)) {
    for (const m of r.methods) {
      const p = r.path.replace(/:[a-z_]+/g, 'x');
      const a = await api(m, p, m === 'POST' ? { body: {} } : {});
      rec(r.path, `${m} ${r.path} is a 404 "not part of the MemoryGrid Engine app"`, a.status === 404 && /not part of the MemoryGrid Engine app/.test(a.text), `${a.status} ${a.text.slice(0, 80)}`);
    }
  }

  // ---- no vault yet: every route that needs one says so in a sentence, none crashes -----------------------------
  const setup0 = await api('GET', '/api/setup');
  rec('/api/setup', 'first run: setup state is needs_vault, default folder under the temp HOME', setup0.json?.state === 'needs_vault' && String(setup0.json?.default_folder).startsWith(HOME), JSON.stringify(setup0.json?.state));
  // plan-exempt — plans/261214-engine-app-small-fixes/plan.md (F4 row); living-docs-exempt — check script
  const st0 = await api('GET', '/api/status');
  rec('/api/status', 'status before a vault is chosen lists no vault (not the bundled engine folder) and says it is not configured', Array.isArray(st0.json?.vaults) && st0.json.vaults.length === 0 && st0.json.configured === false, JSON.stringify(st0.json?.vaults).slice(0, 160));
  for (const r of ROUTES.filter((x) => x.engine && x.kind === 'read' && x.probe?.needs === 'vault')) {
    const a = await api('GET', r.path, { query: r.probe.query });
    rec(r.path, `no vault: ${r.path} answers JSON (status ${a.status}), a sentence when it is an error, never a crash`, a.json !== undefined && (a.status < 400 || (typeof a.json.error === 'string' && a.json.error.length > 15)), `${a.status} ${a.text.slice(0, 120)}`);
  }
  for (const bad of [['', 'no folder was given'], ['relative/folder', 'full path'], ['-rf', 'full path'], ['/tmp/a\u0000b', '']]) {
    const a = await api('POST', '/api/setup/vault', { body: { path: bad[0] } });
    rec('/api/setup/vault', `setup/vault refuses ${JSON.stringify(bad[0])} with a 400 and a sentence`, a.status === 400 && (!bad[1] || a.text.includes(bad[1])), `${a.status} ${a.text.slice(0, 100)}`);
  }
  const noExist = await api('POST', '/api/setup/vault', { body: { path: path.join(HOME, 'does-not-exist') } });
  rec('/api/setup/vault', 'setup/vault refuses a folder that does not exist unless create is set', noExist.status === 400, `${noExist.status} ${noExist.text.slice(0, 100)}`);

  // ---- a vault made by the first-run step ------------------------------------------------------------------------
  const folder = path.join(HOME, 'Documents', 'My Notes ăâ');
  const made = await api('POST', '/api/setup/vault', { body: { path: folder, create: true, lang: 'en' } });
  rec('/api/setup/vault', 'setup/vault creates a folder (spaces and Vietnamese letters in the name) and the state becomes ready', made.status === 200 && made.json?.state !== 'needs_vault' && fs.existsSync(folder), `${made.status} ${made.text.slice(0, 160)}`);
  const setup1 = await api('GET', '/api/setup');
  rec('/api/setup', 'after the folder is chosen, setup says the vault is configured', setup1.json?.vault?.configured === true, JSON.stringify(setup1.json?.vault).slice(0, 160));
  const st = await api('GET', '/api/status');
  rec('/api/status', 'status lists the new vault with its files', Array.isArray(st.json?.vaults) && st.json.vaults.some((v) => String(v.path).includes('My Notes')), JSON.stringify(st.json?.vaults).slice(0, 200));
  // plan-exempt — plans/261214-engine-app-small-fixes/plan.md (F3 row); living-docs-exempt — check script
  const again = await api('POST', '/api/setup/vault', { body: { path: path.join(HOME, 'Documents', 'Second'), create: true, lang: 'en' } });
  rec('/api/setup/vault', 'setup/vault when a notes folder is already set up is a 409 with a sentence, not a 500', again.status === 409 && /already set up/.test(again.text), `${again.status} ${again.text.slice(0, 120)}`);

  // ---- the sample vault ------------------------------------------------------------------------------------------
  const s0 = await api('GET', '/api/sample');
  rec('/api/sample', 'sample: answers JSON before use', s0.status === 200 && s0.json !== undefined, JSON.stringify(s0.json).slice(0, 160));
  const bad = await api('POST', '/api/sample', { body: { action: 'on' } });
  rec('/api/sample', 'sample: an unknown action is a 4xx with a sentence', is4xx(bad) && /action must be/.test(bad.text), `${bad.status} ${bad.text.slice(0, 100)}`);
  const use = await api('POST', '/api/sample', { body: { action: 'use' } });
  rec('/api/sample', 'sample use: 46 notes written into the temp HOME and the vault entry added', use.status === 200 && use.json?.notes === 46 && String(use.json?.vault).startsWith(HOME), `${use.status} ${use.text.slice(0, 160)}`);
  const sampleNotes = path.join(HOME, 'MemoryGrid-sample', 'notes');
  // Writes go to the first writable vault, so the vault of the first-run step is switched off while the sample flows run and back on before the vault checks.
  const vlist0 = await api('GET', '/api/vaults');
  const firstVault = (vlist0.json?.vaults || []).find((v) => v.name !== 'sample')?.name;
  const offFirst = await api('POST', '/api/vaults', { body: { op: 'off', name: firstVault } });
  rec('/api/vaults', 'vaults: the vault of the first-run step can be switched off by name', offFirst.status === 200, `${offFirst.status} ${offFirst.text.slice(0, 120)}`);
  rec(null, 'the sample vault is not empty before the write checks (the folder comparison is not vacuous)', Object.keys(snapshot(sampleNotes)).length >= 46, String(Object.keys(snapshot(sampleNotes)).length));

  // ---- every read of the checklist, on the sample vault -----------------------------------------------------------
  for (const r of ROUTES.filter((x) => x.engine && x.kind === 'read' && x.probe && (x.probe.status ?? 200) === 200 && !x.methods.includes('POST'))) {
    let p = r.path; for (const [k, v] of Object.entries(r.probe.params || {})) p = p.replace(':' + k, encodeURIComponent(v));
    const a = await api('GET', p, { query: r.probe.query });
    const keys = r.probe.keys || [];
    const ok = a.status === 200 && (r.probe.array ? Array.isArray(a.json) : keys.every((k) => a.json && k in a.json));
    rec(r.path, `GET ${p}: 200 with ${r.probe.array ? 'an array' : keys.join(', ') || 'JSON'}`, ok, `${a.status} ${a.text.slice(0, 140)}`);
  }
  for (const r of ROUTES.filter((x) => x.engine && x.kind === 'read' && x.probe?.status === 404 && x.methods.includes('POST'))) {
    const p = r.path.replace(/:([a-z_]+)/g, (_, k) => r.probe.params?.[k] ?? 'x');
    const a = await api('POST', p, { body: {} });
    rec(r.path, `POST ${p}: an unknown tool is refused with a sentence (status ${a.status})`, is4xx(a) && !!a.json?.error, a.text.slice(0, 120));
  }
  const disc = await api('GET', '/api/connections/discover');
  rec('/api/connections/discover', 'connections/discover: no source is a 400 with a sentence', disc.status === 400 && /github or backlog/.test(disc.text), disc.text.slice(0, 100));

  // search
  const sr = await api('GET', '/api/search', { query: { q: 'bột mì nhà cung cấp' } });
  rec('/api/search', 'search (Vietnamese): 10 results, the supplier note first', sr.json?.count === 10 && /nha-cung-cap-bot/.test(sr.json?.results?.[0]?.drawer_id || ''), sr.text.slice(0, 160));
  const sr2 = await api('GET', '/api/search', { query: { q: 'xyzzyplugh' } });
  rec('/api/search', 'search: a nonsense word returns a JSON answer, not an error', sr2.status === 200 && Array.isArray(sr2.json?.results), `${sr2.status} count=${sr2.json?.count}`);
  const sr3 = await api('GET', '/api/search', { query: { q: "'; DROP TABLE notes; -- ../../etc" } });
  rec('/api/search', 'search: a hostile query string is answered like any other', sr3.status === 200 && Array.isArray(sr3.json?.results), `${sr3.status}`);
  const sr4 = await api('GET', '/api/search', { query: { q: 'a'.repeat(5000) } });
  rec('/api/search', 'search: a 5,000-character query does not crash the app', sr4.status < 500, `${sr4.status} ${sr4.text.slice(0, 80)}`);

  // security
  const rf = (q, h) => api('GET', '/api/read-file', { query: { path: q }, headers: h });
  rec('/api/read-file', 'read-file: a note of the vault is returned with its text', (await rf('sample/van-hanh/nha-cung-cap-bot.md')).json?.content?.includes('Bột mì'), '');
  for (const evil of ['/etc/hosts', '../../../../etc/hosts', path.join(HOME, '.config', 'memorygrid', 'vaults.yaml')]) {
    const a = await rf(evil);
    rec('/api/read-file', `read-file refuses ${evil}`, a.status >= 400 && a.json?.content === undefined, `${a.status} ${a.text.slice(0, 80)}`);
  }
  const evilOrigin = { Origin: 'https://evil.example' };
  const origins = [['GET', '/api/search', { query: { q: 'khay' } }], ['GET', '/api/read-file', { query: { path: 'sample/van-hanh/nha-cung-cap-bot.md' } }], ['POST', '/api/notes', { body: { text: 'x' } }], ['POST', '/api/open', { body: { path: 'sample/van-hanh/nha-cung-cap-bot.md' } }], ['GET', '/api/facts', {}], ['POST', '/api/import', { body: { folder: '/tmp' } }], ['POST', '/api/agent-write', { body: { on: true } }]];
  for (const [m, p, o] of origins) {
    const a = await api(m, p, { ...o, headers: evilOrigin });
    rec(p, `${m} ${p} with the Origin https://evil.example is refused (403)`, a.status === 403, `${a.status} ${a.text.slice(0, 80)}`);
  }
  const appOrigin = await api('GET', '/api/search', { query: { q: 'khay' }, headers: { Origin: 'tauri://localhost' } });
  rec('/api/search', "search with the app's own Origin (tauri://localhost) is answered", appOrigin.status === 200, `${appOrigin.status}`);
  const openOut = await api('POST', '/api/open', { body: { path: '/etc/hosts' } });
  rec('/api/open', 'open: a path outside the vaults is refused', openOut.status >= 400, `${openOut.status} ${openOut.text.slice(0, 100)}`);
  rec('/api/open', 'open: the refusal is a 4xx, not a 500, and in English like the rest of the app', is4xx(openOut) && !/[ăâđêôơưáàảãạ]/i.test(openOut.text), `${openOut.status} ${openOut.text.slice(0, 100)}`);
  const bj = await api('POST', '/api/notes', { raw: 'not json' });
  rec('/api/notes', 'a body that is not JSON is a 400, not a crash', bj.status === 400, `${bj.status}`);
  const wm = await api('DELETE', '/api/search');
  rec('/api/search', 'a wrong method (DELETE) is a 405, not a crash', wm.status === 405, `${wm.status}`);
  const nf = await api('GET', '/api/no-such-route');
  rec(null, 'an unknown route is a 404', nf.status === 404, `${nf.status}`);

  // ---- notes ---------------------------------------------------------------------------------------------------
  const before = snapshot(sampleNotes);
  const bad1 = await api('POST', '/api/notes', { body: { text: `key ${FAKE_KEY}` } });
  rec('/api/notes', 'notes: a text that looks like a key is refused (422) and nothing is written', bad1.status === 422 && same(snapshot(sampleNotes), before), `${bad1.status} changed=${diffKeys(before, snapshot(sampleNotes))}`);
  rec('/api/notes', 'notes: the refusal is audited without copying the secret into the audit log', !auditLog(sampleNotes).includes(FAKE_KEY), 'the audit log holds the key text');
  const empty = await api('POST', '/api/notes', { body: {} });
  rec('/api/notes', 'notes: a body without text is refused with a 4xx', is4xx(empty), `${empty.status}`);
  const note = await api('POST', '/api/notes', { body: { text: 'Quy tắc kiểm thử: khay bánh mì để ở kệ giữa vào buổi sáng' } });
  rec('/api/notes', 'notes: a capture is saved and one file is added', note.status === 200 && note.json?.saved === true && diffKeys(before, snapshot(sampleNotes)).length === 1, `${note.status} changed=${diffKeys(before, snapshot(sampleNotes))}`);
  const found = await api('GET', '/api/search', { query: { q: 'khay bánh mì kệ giữa' } });
  rec('/api/search', 'search finds the note just captured', (found.json?.results || []).some((x) => x.drawer_id === note.json?.path), `${note.json?.path}`);
  const rec1 = await api('GET', '/api/notes/recent');
  rec('/api/notes/recent', 'recent lists the new note among the first three', (rec1.json?.notes || []).slice(0, 3).some((x) => x.path === note.json?.path), JSON.stringify(rec1.json?.notes?.slice(0, 2)));

  // ---- review: preview, apply, undo ----------------------------------------------------------------------------
  const target = 'van-hanh/nha-cung-cap-bot.md';
  const snap0 = snapshot(sampleNotes);
  const rp = await api('POST', '/api/review/renew', { body: { paths: [target], apply: false } });
  rec('/api/review/renew', 'review renew preview: says what would change and writes nothing', rp.json?.renewed === 1 && rp.json?.apply === false && same(snapshot(sampleNotes), snap0), rp.text.slice(0, 160));
  const ra = await api('POST', '/api/review/renew', { body: { paths: [target], apply: true } });
  const snap1 = snapshot(sampleNotes);
  rec('/api/review/renew', 'review renew apply: changes the one note and records an undo', ra.status === 200 && diffKeys(snap0, snap1).filter((k) => k.endsWith('nha-cung-cap-bot.md')).length === 1 && !!ra.json?.undo_file, `${ra.status} ${ra.text.slice(0, 160)} changed=${diffKeys(snap0, snap1)}`);
  const rb = await api('POST', '/api/review/renew', { body: { paths: ['../../etc/hosts'], apply: true } });
  rec('/api/review/renew', 'review renew: a path outside the vault is refused', (rb.json?.refused || []).length === 1 || rb.status >= 400, rb.text.slice(0, 120));
  const up = await api('POST', '/api/review/undo', { body: { apply: false } });
  rec('/api/review/undo', 'review undo preview: lists the note and writes nothing', (up.json?.notes || []).length === 1 && same(snapshot(sampleNotes), snap1), up.text.slice(0, 160));
  const ua = await api('POST', '/api/review/undo', { body: { apply: true } });
  rec('/api/review/undo', 'review undo apply: the folder is byte-for-byte what it was before the renewal', ua.status === 200 && same(snapshot(sampleNotes), snap0), `${ua.status} changed=${diffKeys(snap0, snapshot(sampleNotes))}`);

  // ---- import: preview, apply, refusal -------------------------------------------------------------------------
  const imp = path.join(HOME, 'MemoryGrid-sample', 'to-import');
  const s2 = snapshot(sampleNotes);
  const ip = await api('POST', '/api/import', { body: { folder: imp } });
  rec('/api/import', 'import preview: lists 3 files to copy and writes nothing', ip.json?.apply === false && ip.json?.counts?.copy === 3 && same(snapshot(sampleNotes), s2), ip.text.slice(0, 140));
  const ia = await api('POST', '/api/import', { body: { folder: imp, apply: true } });
  rec('/api/import', 'import apply: 3 files appear in the vault', ia.status === 200 && diffKeys(s2, snapshot(sampleNotes)).length === 3, `${ia.status} ${ia.text.slice(0, 120)}`);
  const ib = await api('POST', '/api/import', { body: { folder: imp, into: '../x' } });
  rec('/api/import', 'import: --into outside the vault is refused (400)', ib.status === 400, `${ib.status} ${ib.text.slice(0, 100)}`);
  const ic = await api('POST', '/api/import', { body: { folder: '/nonexistent/folder' } });
  rec('/api/import', 'import: a folder that does not exist is a 4xx with a sentence', is4xx(ic), `${ic.status} ${ic.text.slice(0, 100)}`);

  // ---- lesson --------------------------------------------------------------------------------------------------
  const ls = await api('POST', '/api/lesson/save', { body: { domain: 'bakery', text: 'Keep butter at 4 degrees', condition: 'x', source: 's', verify: 'v' } });
  rec('/api/lesson/save', 'lesson save: a condition under 15 characters is refused with a sentence', ls.status === 400 && /15/.test(ls.text), `${ls.status} ${ls.text.slice(0, 100)}`);
  const ls2 = await api('POST', '/api/lesson/save', { body: { domain: 'bakery', text: 'Keep butter at 4 degrees in the fridge, wrapped', condition: 'when the butter is used for laminated dough', source: 'verify run', verify: 'read the note' } });
  rec('/api/lesson/save', 'lesson save: a complete lesson is saved as a note', ls2.status === 200, `${ls2.status} ${ls2.text.slice(0, 140)}`);
  const ls3 = await api('POST', '/api/lesson', { body: { topic: 1, provider: 'cli', model: 'x', plan: true } });
  rec('/api/lesson', 'lesson: the plan of a lesson answers JSON, a 4xx with a sentence at worst', ls3.status < 500 && ls3.json !== undefined, `${ls3.status} ${ls3.text.slice(0, 120)}`);

  const onFirst = await api('POST', '/api/vaults', { body: { op: 'on', name: firstVault } });
  rec('/api/vaults', 'vaults: the vault of the first-run step can be switched on again', onFirst.status === 200, `${onFirst.status} ${onFirst.text.slice(0, 120)}`);
  // ---- vaults --------------------------------------------------------------------------------------------------
  const vs = await api('GET', '/api/vaults');
  const names = (vs.json?.vaults || []).map((v) => v.name);
  rec('/api/vaults', 'vaults: lists the vault of the first-run step and the sample', names.length === 2 && names.includes('sample'), JSON.stringify(names));
  const vOff = await api('POST', '/api/vaults', { body: { op: 'off', name: 'sample' } });
  const vs2 = await api('GET', '/api/vaults');
  rec('/api/vaults', 'vaults: disable turns the sample off, vaults.yaml shows it', vOff.status === 200 && (vs2.json?.vaults || []).find((v) => v.name === 'sample')?.enabled === false, `${vOff.status} ${vOff.text.slice(0, 120)}`);
  const vOn = await api('POST', '/api/vaults', { body: { op: 'on', name: 'sample' } });
  const vs3 = await api('GET', '/api/vaults');
  rec('/api/vaults', 'vaults: enable turns it back on', vOn.status === 200 && (vs3.json?.vaults || []).find((v) => v.name === 'sample')?.enabled === true, `${vOn.status} ${vOn.text.slice(0, 120)}`);
  const vBad = await api('POST', '/api/vaults', { body: { op: 'no-such-op' } });
  rec('/api/vaults', 'vaults: an unknown op is a 4xx with a sentence', is4xx(vBad), `${vBad.status} ${vBad.text.slice(0, 100)}`);
  const vNo = await api('POST', '/api/vaults', { body: { op: 'off', name: 'nope-vault' } });
  rec('/api/vaults', 'vaults: disabling a vault that does not exist is a 4xx', is4xx(vNo), `${vNo.status} ${vNo.text.slice(0, 100)}`);

  // ---- agent write, presets, features -------------------------------------------------------------------------
  const aw0 = await api('GET', '/api/agent-write');
  rec('/api/agent-write', 'agent-write: off on a new HOME', aw0.json?.on === false, JSON.stringify(aw0.json));
  const aw1 = await api('POST', '/api/agent-write', { body: { on: true } });
  const awFile = aw1.json?.file;
  rec('/api/agent-write', 'agent-write: on, and the file under the temp HOME exists', aw1.json?.on === true && awFile && fs.existsSync(awFile) && String(awFile).startsWith(HOME), JSON.stringify(aw1.json));
  const aw2 = await api('POST', '/api/agent-write', { body: { on: false } });
  rec('/api/agent-write', 'agent-write: off again, the file is gone', aw2.json?.on === false && !fs.existsSync(awFile), JSON.stringify(aw2.json));
  const awBad = await api('POST', '/api/agent-write', { body: { on: 'yes' } });
  rec('/api/agent-write', 'agent-write: a non-boolean is a 4xx', is4xx(awBad), `${awBad.status}`);

  const dn0 = await api('POST', '/api/brain-presets/deny-names', { body: { names: ['acme', 'projectx'] } });
  const dn1 = await api('GET', '/api/brain-presets/deny-names');
  rec('/api/brain-presets/deny-names', 'deny-names: POST sets two names, GET returns them', dn0.status === 200 && same(dn1.json?.names, ['acme', 'projectx']), JSON.stringify(dn1.json?.names));
  const dn2 = await api('POST', '/api/brain-presets/deny-names', { body: { names: ['a\nb'] } });
  rec('/api/brain-presets/deny-names', 'deny-names: a name with a newline is refused', is4xx(dn2), `${dn2.status}`);
  const pu = await api('POST', '/api/brain-presets/undo', { body: {} });
  rec('/api/brain-presets/undo', 'presets undo: with nothing applied it says so (4xx with a sentence)', is4xx(pu) && /nothing to undo/.test(pu.text), `${pu.status} ${pu.text.slice(0, 100)}`);
  const pa = await api('POST', '/api/brain-presets/add/no-such-set', { body: {} });
  rec('/api/brain-presets/:op/:id', 'presets add: an unknown preset is a 4xx with a sentence', is4xx(pa) && /does not exist/.test(pa.text), `${pa.status} ${pa.text.slice(0, 100)}`);
  const px = await api('POST', '/api/brain-presets/drop-everything/x', { body: {} });
  rec('/api/brain-presets/:op/:id', 'presets: an unknown operation is a 4xx', is4xx(px), `${px.status} ${px.text.slice(0, 80)}`);
  const exportTo = path.join(HOME, 'preset-out');
  const pe = await api('POST', '/api/brain-presets/export', { body: { id: 'no-such-set', to: exportTo } });
  rec('/api/brain-presets/export', 'presets export: an unknown preset is a 4xx with a sentence', is4xx(pe), `${pe.status} ${pe.text.slice(0, 100)}`);
  const pe2 = await api('POST', '/api/brain-presets/export', { body: { id: '../x', to: exportTo } });
  rec('/api/brain-presets/export', 'presets export: an id with .. is refused', is4xx(pe2), `${pe2.status} ${pe2.text.slice(0, 100)}`);
  const pi = await api('POST', '/api/brain-presets/import/preview', { body: { folder: path.join(HOME, 'no-such-folder') } });
  // plan-exempt — plans/261214-engine-app-small-fixes/plan.md (F5: rows follow the three fixes and the F2 correction); living-docs-exempt — check script
  rec('/api/brain-presets/import/preview', 'presets import preview: a folder that does not exist is refused in a sentence (ok:false and the reason in refused, which the screen shows)', pi.status === 200 && pi.json?.ok === false && Array.isArray(pi.json?.refused) && pi.json.refused.some((s) => /does not exist/.test(s)), `${pi.status} ${pi.text.slice(0, 100)}`);
  const pia = await api('POST', '/api/brain-presets/import/apply', { body: { folder: path.join(HOME, 'no-such-folder') } });
  rec('/api/brain-presets/import/apply', 'presets import apply: a folder that does not exist is a 4xx with a sentence', is4xx(pia), `${pia.status} ${pia.text.slice(0, 100)}`);
  const piu = await api('POST', '/api/brain-presets/import/undo', { body: {} });
  rec('/api/brain-presets/import/undo', 'presets import undo: with nothing imported it says so in a sentence and changes nothing', (is4xx(piu) || (piu.status === 200 && piu.json?.undone === false)) && /nothing|no import/.test(piu.text), `${piu.status} ${piu.text.slice(0, 100)}`);

  const f1 = await api('GET', '/api/features/no-such-feature');
  rec('/api/features/:id', 'features: an unknown id is refused with a sentence (4xx)', is4xx(f1) && !!f1.json?.error, `${f1.status} ${f1.text.slice(0, 80)}`);
  const f2 = await api('POST', '/api/features/zz-verify/scaffold', { body: { name: 'Verify', plain: 'A feature made by the verify script.' } });
  rec('/api/features/:id/scaffold', 'features scaffold: writes feature.yaml under the temp HOME', f2.status === 200 && String(f2.json?.file).startsWith(HOME) && fs.existsSync(f2.json.file), `${f2.status} ${f2.text.slice(0, 120)}`);
  const f3 = await api('POST', '/api/features/zz-verify/scaffold', { body: {} });
  rec('/api/features/:id/scaffold', 'features scaffold: a second scaffold of the same id does not overwrite (4xx)', is4xx(f3), `${f3.status} ${f3.text.slice(0, 100)}`);
  const f4 = await api('POST', '/api/features/..%2Fx/scaffold', { body: {} });
  rec('/api/features/:id/scaffold', 'features scaffold: an id with a slash is refused', f4.status === 400, `${f4.status}`);
  const f5 = await api('GET', '/api/features/zz-verify');
  rec('/api/features/:id', 'features: the scaffolded feature can be opened', f5.status === 200, `${f5.status}`);
  const f6 = await api('POST', '/api/features/zz-verify/eval', { body: {} });
  rec('/api/features/:id/eval', 'features eval stays shut in the engine app (404)', f6.status === 404, `${f6.status}`);

  // ---- hosts and hooks --------------------------------------------------------------------------------------------
  const hosts = await api('GET', '/api/connect');
  const hid = Object.fromEntries((hosts.json?.hosts || []).map((h) => [h.id, h]));
  rec('/api/connect', 'connect: claude-code and omp are checked, at least one other host is not', hid['claude-code']?.checked === true && hid['omp']?.checked === true && (hosts.json?.hosts || []).filter((h) => !h.checked).length >= 1, JSON.stringify(hosts.json?.hosts?.map((h) => h.id + ':' + h.checked)));
  const cs = await api('GET', '/api/connect/claude-code');
  rec('/api/connect/:host', 'connect show: prints a claude mcp add command', /claude mcp add/.test(cs.json?.text || ''), (cs.text || '').slice(0, 120));
  const cn = await api('GET', '/api/connect/not-a-host');
  rec('/api/connect/:host', 'connect show: an unknown host is a 4xx', is4xx(cn), `${cn.status} ${cn.text.slice(0, 80)}`);
  const cc = await api('POST', '/api/connect/claude-code', { body: {} });
  rec('/api/connect/:host', 'connect apply: without confirm nothing is changed (400)', cc.status === 400 && /confirm/.test(cc.text), `${cc.status} ${cc.text.slice(0, 100)}`);
  const hk0 = await api('GET', '/api/hook/claude-code');
  const settings = path.join(HOME, '.claude', 'settings.json');
  rec('/api/hook/:host', 'hook preview: shows the diff and writes nothing', hk0.json?.preview?.applied === false && !fs.existsSync(settings), JSON.stringify(hk0.json?.preview).slice(0, 160));
  const hk1 = await api('POST', '/api/hook/claude-code', { body: { action: 'add' } });
  rec('/api/hook/:host', 'hook apply without confirm is refused and writes nothing', hk1.status === 400 && !fs.existsSync(settings), `${hk1.status} ${hk1.text.slice(0, 80)}`);
  const hk2 = await api('POST', '/api/hook/claude-code', { body: { action: 'add', confirm: true } });
  rec('/api/hook/:host', 'hook apply with confirm: the hook is in settings.json under the temp HOME', hk2.status === 200 && fs.existsSync(settings) && /mg|memory/.test(fs.readFileSync(settings, 'utf8')), `${hk2.status} ${hk2.text.slice(0, 140)}`);
  const hk3 = await api('GET', '/api/hook/claude-code');
  rec('/api/hook/:host', 'hook: after apply the next preview offers remove, not add', hk3.json?.next === 'remove', JSON.stringify(hk3.json?.next));
  const hk4 = await api('POST', '/api/hook/claude-code', { body: { action: 'remove', confirm: true } });
  const settingsAfter = fs.existsSync(settings) ? fs.readFileSync(settings, 'utf8') : '';
  rec('/api/hook/:host', 'hook remove: the hook is gone from settings.json', hk4.status === 200 && !/mg memory|memory hook|recall/.test(settingsAfter), `${hk4.status} ${hk4.text.slice(0, 100)} ${settingsAfter.slice(0, 120)}`);
  const hkBad = await api('POST', '/api/hook/claude-code', { body: { action: 'explode', confirm: true } });
  rec('/api/hook/:host', 'hook: an unknown action is a 4xx', is4xx(hkBad), `${hkBad.status} ${hkBad.text.slice(0, 80)}`);

  // ---- connections ----------------------------------------------------------------------------------------------
  const c0 = await api('GET', '/api/connections');
  rec('/api/connections', 'connections: empty list on a new HOME', Array.isArray(c0.json?.connections?.connections) && c0.json.connections.connections.length === 0, '');
  const c1 = await api('POST', '/api/connections', { body: { name: 'f1', source: 'folder' } });
  rec('/api/connections', 'connections add: a folder source without path and scope is refused with a sentence', is4xx(c1) && /required/.test(c1.text), `${c1.status} ${c1.text.slice(0, 120)}`);
  const exp = path.join(HOME, 'exports'); fs.mkdirSync(exp, { recursive: true }); fs.writeFileSync(path.join(exp, 'comments.md'), '# Comments\n\nA note exported from a drive.\n');
  const c2 = await api('POST', '/api/connections', { body: { name: 'f1', source: 'folder', settings: { path: exp, scope: 'drive-comments' } } });
  const c3 = await api('GET', '/api/connections');
  rec('/api/connections', 'connections add: a folder source is added and listed', c2.status === 200 && (c3.json?.connections?.connections || []).some((c) => c.name === 'f1'), `${c2.status} ${c2.text.slice(0, 120)}`);
  const c4 = await api('POST', '/api/connections/f1/disable', { body: {} });
  const c5 = await api('GET', '/api/connections');
  rec('/api/connections/:name/disable', 'connections disable: the list shows it off', c4.status === 200 && (c5.json?.connections?.connections || []).find((c) => c.name === 'f1')?.enabled === false, `${c4.status} ${c4.text.slice(0, 100)}`);
  const c6 = await api('POST', '/api/connections/f1/enable', { body: {} });
  const c7 = await api('GET', '/api/connections');
  rec('/api/connections/:name/enable', 'connections enable: the list shows it on', c6.status === 200 && (c7.json?.connections?.connections || []).find((c) => c.name === 'f1')?.enabled === true, `${c6.status} ${c6.text.slice(0, 100)}`);
  const c8 = await api('POST', '/api/connections/nope/enable', { body: {} });
  rec('/api/connections/:name/enable', 'connections enable: an unknown connection is a 4xx with a sentence', is4xx(c8), `${c8.status} ${c8.text.slice(0, 100)}`);
  const c9 = await api('POST', '/api/connections/nope/check', { body: {} });
  rec('/api/connections/:name/check', 'connections check: an unknown connection is a 4xx with a sentence', is4xx(c9), `${c9.status} ${c9.text.slice(0, 100)}`);
  const cm = await api('POST', '/api/connections/map', { body: { source: 'folder', scope: 'drive-comments', project: 'no-such-project' } });
  rec('/api/connections/map', 'connections map: a project that is not in the registry is refused with a sentence', is4xx(cm), `${cm.status} ${cm.text.slice(0, 120)}`);
  const cr = await api('PUT', '/api/connections/credential', { body: { credential_env: 'X', value: '' } });
  rec('/api/connections/credential', 'connections credential: an empty or malformed key is refused before the keychain is touched', is4xx(cr), `${cr.status} ${cr.text.slice(0, 100)}`);
  const crd = await api('DELETE', '/api/connections/credential/no%20such%20var');
  rec('/api/connections/credential/:credential_env', 'connections credential delete: a malformed name is refused before the keychain is touched', is4xx(crd), `${crd.status} ${crd.text.slice(0, 100)}`);

  // ---- skill eval ------------------------------------------------------------------------------------------------
  const se = await api('GET', '/api/skill-eval');
  rec('/api/skill-eval', 'skill-eval: lists providers and never a key', se.status === 200 && !/sk-[A-Za-z0-9]{10,}/.test(se.text), se.text.slice(0, 100));
  const sk = await api('POST', '/api/skill-eval/key', { body: { provider: 'nope', key: 'k' } });
  rec('/api/skill-eval/key', 'skill-eval key: a malformed key is refused (4xx) before the keychain is touched', is4xx(sk), `${sk.status} ${sk.text.slice(0, 100)}`);
  const sr5 = await api('POST', '/api/skill-eval/run', { body: { skill: 'x', provider: 'cli', model: 'x', expect_calls: 1 } });
  rec('/api/skill-eval/run', 'skill-eval run: with no command or key set it refuses with a sentence and runs nothing', is4xx(sr5) && !!sr5.json?.error, `${sr5.status} ${sr5.text.slice(0, 140)}`);

  // ---- progress --------------------------------------------------------------------------------------------------
  const pr = await api('POST', '/api/progress/add', { body: { project: 'verify-run', status: 'note', text: 'a line from the verify script', root: sampleNotes } });
  rec('/api/progress/add', 'progress add: writes one line into the log of the project', pr.status === 200 && /a line from the verify script/.test(pr.text), `${pr.status} ${pr.text.slice(0, 140)}`);
  const pp = await api('GET', '/api/progress/project/verify-run', {});
  rec('/api/progress/project/:name', 'progress: the project now shows its entry', pp.status === 200 && pp.json?.entries >= 1, pp.text.slice(0, 140));
  const prs = await api('POST', '/api/progress/add', { body: { project: 'verify-run', status: 'note', text: `key ${FAKE_KEY}`, root: sampleNotes } });
  rec('/api/progress/add', 'progress add: a text that looks like a key is refused', is4xx(prs), `${prs.status} ${prs.text.slice(0, 100)}`);
  const prb = await api('POST', '/api/progress/add', { body: { project: 'verify-run', status: 'exploding', text: 'x', root: sampleNotes } });
  rec('/api/progress/add', 'progress add: an unknown status is refused with a sentence', is4xx(prb), `${prb.status} ${prb.text.slice(0, 100)}`);
  const pw = await api('POST', '/api/progress/watch', { body: { project: 'verify-run', folder: 'relative', root: sampleNotes } });
  rec('/api/progress/watch', 'progress watch: a relative folder is refused', is4xx(pw), `${pw.status} ${pw.text.slice(0, 100)}`);
  const watchDir = path.join(HOME, 'watched'); fs.mkdirSync(watchDir);
  const pw2 = await api('POST', '/api/progress/watch', { body: { project: 'verify-run', folder: watchDir, root: sampleNotes } });
  rec('/api/progress/watch', 'progress watch: an absolute existing folder is accepted', pw2.status === 200, `${pw2.status} ${pw2.text.slice(0, 120)}`);
  const pw3 = await api('POST', '/api/progress/unwatch', { body: { project: 'verify-run', root: sampleNotes } });
  rec('/api/progress/unwatch', 'progress unwatch: removes it', pw3.status === 200, `${pw3.status} ${pw3.text.slice(0, 120)}`);

  // ---- tools ------------------------------------------------------------------------------------------------------
  const tl = await api('GET', '/api/tools');
  const first = tl.json?.tools?.[0]?.name;
  if (first) {
    const tc = await api('POST', `/api/tools/${encodeURIComponent(first)}/check`, { body: {} });
    rec('/api/tools/:name/check', `tools check: a known tool (${first}) answers with its steps`, tc.status === 200 && Array.isArray(tc.json?.steps), `${tc.status} ${tc.text.slice(0, 120)}`);
    const tp = await api('POST', `/api/tools/${encodeURIComponent(first)}/propose`, { body: {} });
    rec('/api/tools/:name/propose', 'tools propose: a known tool answers with a command as text and runs nothing', tp.status === 200 && typeof (tp.json?.text ?? tp.json?.command) === 'string', `${tp.status} ${tp.text.slice(0, 120)}`);
  } else {
    rec('/api/tools/:name/check', 'tools: the inventory is empty, so a known tool cannot be tried (not checked)', true, 'not checked on a known tool');
  }

  // ---- drop the sample and see the vault entry go -----------------------------------------------------------------
  const drop = await api('POST', '/api/sample', { body: { action: 'drop' } });
  const vs4 = await api('GET', '/api/vaults');
  rec('/api/sample', 'sample drop: the entry goes, the vault of the first-run step stays', drop.status === 200 && (vs4.json?.vaults || []).length === 1 && fs.existsSync(folder), `${drop.status} ${drop.text.slice(0, 100)}`);
}

function finish(version) {
  const failed = results.filter((r) => r.status === 'fail');
  const notChecked = ROUTES.filter((r) => !covered.has(r.path)).map((r) => r.path);
  const out = { app: APP, version, at: new Date().toISOString(), total: results.length, pass: results.length - failed.length, fail: failed.length, failed, routesWithoutAResult: notChecked };
  console.log(`\n${out.pass}/${out.total} checks pass, ${out.fail} fail; ${notChecked.length} of ${ROUTES.length} checklist routes have no check here: ${notChecked.join(', ') || 'none'}`);
  if (flag('--report')) fs.writeFileSync(flag('--report'), JSON.stringify({ ...out, results }, null, 2));
  if (!flag('--keep-home')) fs.rmSync(HOME, { recursive: true, force: true }); else console.log(`kept ${HOME}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
