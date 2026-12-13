// plan: plans/261116-memory-core-followup/plan.md (Phase 3, approved: APPROVE: build 261116-memory-core-followup)
//
// The shared HTTP service as a real child process, the way launchd runs it, plus the guards that keep it local.

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { allowedHost, allowedOrigin, parseExtraHostPorts } from '../http-transport.mjs';
import { createBackend } from '../tier0/index.mjs';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mcp-server.mjs');

function fixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-http-'));
  const vault = path.join(tmp, 'vault');
  fs.mkdirSync(path.join(vault, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(vault, 'notes/alpha.md'), '# Alpha\n\nHow to deploy the zebra service with a rolling restart.\n');
  fs.writeFileSync(path.join(vault, 'notes/beta.md'), '# Hướng dẫn\n\nCách cài đặt máy chủ và cấu hình tường lửa.\n');
  return { tmp, vault, data: path.join(tmp, 'data'), clean: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

/** Starts the service on a free port and resolves once it reports the address. */
async function startService(f, extraEnv = {}, args = []) {
  // plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, A2): the service asks for a token by default; these tests are about everything else, so they turn it off and keep any token file inside the fixture.
  const child = spawn(process.execPath, ['--no-warnings', SERVER, '--transport', 'http', '--port', '0', ...args], { env: { ...process.env, MG_MEMORY_VAULT: f.vault, MG_MEMORY_DATA: f.data, MG_MEMORY_EMBED_MODEL: '', MG_MEMORY_AUTH: 'off', MG_MEMORY_TOKEN_FILE: path.join(f.tmp, 'token'), MG_MEMORY_VAULTS_FILE: path.join(f.tmp, 'no-vaults.yaml'), ...extraEnv }, stdio: ['ignore', 'ignore', 'pipe'] });
  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 38, T112): a service that is late is killed, and the timer is cleared once it answers or exits. It used to be left running: a test run whose
  // service started after the 15 s limit never ended (the child kept the event loop alive), which held the only CI runner for 37 minutes.
  const url = await new Promise((resolve, reject) => {
    const rl = readline.createInterface({ input: child.stderr });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('service did not start')); }, 15000);
    rl.on('line', (l) => { try { const j = JSON.parse(l); if (j.listening) { clearTimeout(timer); resolve(j.listening); } } catch { /* not the address line */ } });
    child.on('exit', (c) => { clearTimeout(timer); reject(new Error(`service exited early (${c})`)); });
  });
  const port = Number(new URL(url).port);
  return { url, port, stop: () => new Promise((r) => { child.on('exit', r); child.kill('SIGTERM'); }) };
}

function request(port, { method = 'GET', pathname = '/', body, headers = {} }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: pathname, headers: { ...headers } }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, body: data ? JSON.parse(data) : null }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}
const rpc = (port, method, params, id = 1) => request(port, { method: 'POST', pathname: '/mcp', headers: { 'Content-Type': 'application/json' }, body: { jsonrpc: '2.0', id, method, params } });

test('Host and Origin rules accept only the loopback address and the real port', () => {
  assert.equal(allowedHost('127.0.0.1:43818', 43818), true);
  assert.equal(allowedHost('localhost:43818', 43818), true);
  assert.equal(allowedHost('evil.example:43818', 43818), false, 'a rebinding host is refused');
  assert.equal(allowedHost('127.0.0.1:9999', 43818), false);
  assert.equal(allowedHost(undefined, 43818), false);
  assert.equal(allowedOrigin(undefined), true, 'a non-browser client sends no Origin');
  assert.equal(allowedOrigin('http://localhost:3000'), true);
  assert.equal(allowedOrigin('https://evil.example'), false);
  assert.equal(allowedOrigin('not a url'), false);
});

test('the service answers health, lists tools and searches over HTTP', async () => {
  const f = fixture();
  const svc = await startService(f);
  try {
    assert.deepEqual((await request(svc.port, { pathname: '/health' })).body.ok, true);
    const list = await rpc(svc.port, 'tools/list');
    assert.ok(list.body.result.tools.some((t) => t.name === 'memory_search'));
    const r = await rpc(svc.port, 'tools/call', { name: 'memory_search', arguments: { query: 'zebra' } }, 2);
    assert.equal(JSON.parse(r.body.result.content[0].text)[0].path, 'notes/alpha.md');
    const vi = await rpc(svc.port, 'tools/call', { name: 'memory_search', arguments: { query: 'cài đặt máy chủ' } }, 3);
    assert.equal(JSON.parse(vi.body.result.content[0].text)[0].path, 'notes/beta.md');
  } finally { await svc.stop(); f.clean(); }
});

test('a notification gets 202, a batch gets an array, and malformed JSON gets 400', async () => {
  const f = fixture();
  const svc = await startService(f);
  try {
    const note = await request(svc.port, { method: 'POST', pathname: '/mcp', body: { jsonrpc: '2.0', method: 'notifications/initialized' } });
    assert.equal(note.status, 202);
    const batch = await request(svc.port, { method: 'POST', pathname: '/mcp', body: [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }] });
    assert.equal(batch.body.length, 2);
    assert.equal((await request(svc.port, { method: 'POST', pathname: '/mcp', body: '{not json' })).status, 400);
  } finally { await svc.stop(); f.clean(); }
});

test('the service refuses a foreign Host, a foreign Origin, the wrong method, an unknown path and an oversized body', async () => {
  const f = fixture();
  const svc = await startService(f);
  try {
    assert.equal((await request(svc.port, { pathname: '/health', headers: { Host: 'evil.example' } })).status, 403);
    assert.equal((await request(svc.port, { pathname: '/health', headers: { Origin: 'https://evil.example' } })).status, 403);
    assert.equal((await request(svc.port, { pathname: '/mcp' })).status, 405);
    assert.equal((await request(svc.port, { pathname: '/other' })).status, 404);
    const big = await request(svc.port, { method: 'POST', pathname: '/mcp', body: `{"jsonrpc":"2.0","id":1,"method":"ping","pad":"${'x'.repeat(1_200_000)}"}` }).catch((e) => ({ status: e.code === 'ECONNRESET' || e.code === 'EPIPE' ? 413 : 0 }));
    assert.equal(big.status, 413, 'a body over the limit is refused');
    assert.equal((await request(svc.port, { pathname: '/health' })).status, 200, 'the service survives the oversized request');
  } finally { await svc.stop(); f.clean(); }
});

test('a note added while the service runs is found after its periodic reindex', async () => {
  const f = fixture();
  const svc = await startService(f, {}, ['--reindex-interval', '1']);
  try {
    fs.writeFileSync(path.join(f.vault, 'notes/new.md'), '# New\n\nplatypus migration checklist\n');
    let found = [];
    for (let i = 0; i < 40 && found.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 250));
      const r = await rpc(svc.port, 'tools/call', { name: 'memory_search', arguments: { query: 'platypus' } }, 10 + i);
      found = JSON.parse(r.body.result.content[0].text);
    }
    assert.equal(found[0]?.path, 'notes/new.md');
  } finally { await svc.stop(); f.clean(); }
});

test('several processes can read and write the same index at once without a locking error', async () => {
  const f = fixture();
  const svc = await startService(f, {}, ['--reindex-interval', '1']);
  try {
    // Two more processes of the same program open the same index directly while the service is serving.
    const worker = (n) => new Promise((resolve) => {
      const code = `
        const { createBackend } = await import(${JSON.stringify(new URL('../tier0/index.mjs', import.meta.url).href)});
        const b = createBackend({ vaultRoot: ${JSON.stringify(f.vault)}, dataDir: ${JSON.stringify(f.data)} });
        let errors = 0;
        for (let i = 0; i < 25; i++) {
          try {
            b.capture('worker ${n} note number ' + i + ' zzmark' + ${n} + 'x' + i);
            await b.search('zebra');
            b.reindex();
          } catch (e) { errors++; process.stderr.write(String(e.message) + '\\n'); }
        }
        await b.close();
        console.log(JSON.stringify({ errors }));`;
      const c = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      c.stdout.on('data', (d) => (out += d));
      c.stderr.on('data', (d) => (err += d));
      c.on('exit', () => resolve({ out, err }));
    });
    const [a, b] = await Promise.all([worker(1), worker(2)]);
    const served = [];
    for (let i = 0; i < 30; i++) served.push(rpc(svc.port, 'tools/call', { name: 'memory_search', arguments: { query: 'zebra' } }, 100 + i));
    const answers = await Promise.all(served);
    assert.deepEqual(JSON.parse(a.out.trim() || '{"errors":-1}'), { errors: 0 }, `worker 1 stderr: ${a.err.slice(0, 200)}`);
    assert.deepEqual(JSON.parse(b.out.trim() || '{"errors":-1}'), { errors: 0 }, `worker 2 stderr: ${b.err.slice(0, 200)}`);
    assert.ok(answers.every((r) => !r.body.result.isError), 'the service answered every search while the others wrote');
  } finally { await svc.stop(); f.clean(); }
});

test('opening the same index twice in one process is allowed and both see the same notes', async () => {
  const f = fixture();
  try {
    const a = createBackend({ vaultRoot: f.vault, dataDir: f.data });
    a.reindex({ full: true });
    const b = createBackend({ vaultRoot: f.vault, dataDir: f.data });
    assert.equal((await b.search('zebra'))[0].path, 'notes/alpha.md');
    await a.close(); await b.close();
  } finally { f.clean(); }
});

// plan: plans/261122-multi-machine-work-log/plan.md (Phase 5, approved: APPROVE: build 261122-multi-machine-work-log)
// A forwarded port (ssh -L) makes the client send a Host header with ITS port. MG_MEMORY_EXTRA_HOST_PORTS lists the extra ports the Host check accepts.
// Nothing else widens: the peer must still be loopback, the name must still be the loopback name, the Origin check stays.

function freePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
    s.on('error', reject);
  });
}

test('allowedHost accepts a listed extra port, on a loopback name only', () => {
  assert.equal(allowedHost('127.0.0.1:45000', 43818, [45000]), true);
  assert.equal(allowedHost('localhost:45000', 43818, [45000]), true);
  assert.equal(allowedHost('[::1]:45000', 43818, [45000]), true);
  assert.equal(allowedHost('127.0.0.1:43818', 43818, [45000]), true, 'the real port still works');
  assert.equal(allowedHost('127.0.0.1:45001', 43818, [45000]), false, 'an unlisted port is refused');
  assert.equal(allowedHost('evil.example:45000', 43818, [45000]), false, 'a listed port does not make a foreign name acceptable');
  assert.equal(allowedHost('127.0.0.1:45000', 43818), false, 'no list, no extra port');
  assert.equal(allowedHost('127.0.0.1:45000', 43818, []), false);
});

test('parseExtraHostPorts reads a comma list and refuses anything that is not a port', () => {
  assert.deepEqual(parseExtraHostPorts(undefined), []);
  assert.deepEqual(parseExtraHostPorts(''), []);
  assert.deepEqual(parseExtraHostPorts('45000'), [45000]);
  assert.deepEqual(parseExtraHostPorts(' 45000 , 45001 '), [45000, 45001]);
  for (const bad of ['abc', '0', '70000', '45000.5', '-1', '45000,,45001', '45000;45001', '0x10']) {
    assert.throws(() => parseExtraHostPorts(bad), /MG_MEMORY_EXTRA_HOST_PORTS/, `refused: ${bad}`);
  }
});

test('the service accepts a forwarded port only when it is listed, and keeps every other guard', async () => {
  const f = fixture();
  const forwarded = await freePort();
  const svc = await startService(f, { MG_MEMORY_EXTRA_HOST_PORTS: String(forwarded) });
  try {
    assert.equal((await request(svc.port, { pathname: '/health', headers: { Host: `127.0.0.1:${forwarded}` } })).status, 200, 'the listed port is accepted');
    assert.equal((await request(svc.port, { pathname: '/health', headers: { Host: `127.0.0.1:${svc.port}` } })).status, 200, 'the real port still works');
    // Ports are handed out one after another, so forwarded + 1 can be the service's own port (that one IS allowed): pick one that is neither.
    const unlisted = [forwarded + 1, forwarded + 2, forwarded + 3].find((p) => p !== svc.port);
    assert.equal((await request(svc.port, { pathname: '/health', headers: { Host: `127.0.0.1:${unlisted}` } })).status, 403, 'an unlisted port is refused');
    assert.equal((await request(svc.port, { pathname: '/health', headers: { Host: `evil.example:${forwarded}` } })).status, 403, 'a foreign name is refused');
    assert.equal((await request(svc.port, { pathname: '/health', headers: { Host: `127.0.0.1:${forwarded}`, Origin: 'https://evil.example' } })).status, 403, 'a foreign Origin is refused');
    const search = await request(svc.port, { method: 'POST', pathname: '/mcp', headers: { Host: `127.0.0.1:${forwarded}`, 'Content-Type': 'application/json' }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'memory_search', arguments: { query: 'zebra' } } } });
    assert.equal(search.status, 200);
    assert.match(JSON.stringify(search.body), /alpha\.md/, 'a search through the forwarded port finds the note');
  } finally { await svc.stop(); f.clean(); }
});

test('without the setting a forwarded port is refused, and a bad setting stops the service instead of being ignored', async () => {
  const f = fixture();
  const forwarded = await freePort();
  const svc = await startService(f);
  try {
    assert.equal((await request(svc.port, { pathname: '/health', headers: { Host: `127.0.0.1:${forwarded}` } })).status, 403);
  } finally { await svc.stop(); }
  await assert.rejects(startService(f, { MG_MEMORY_EXTRA_HOST_PORTS: 'abc' }), /exited early/);
  f.clean();
});

test('the service asks for a token by default: 401 without it or with a wrong one, 200 with it, /health stays open', async () => {
  const f = fixture();
  const tokenFile = path.join(f.tmp, 'cfg', 'memory-token');
  const svc = await startService(f, { MG_MEMORY_AUTH: '', MG_MEMORY_TOKEN: '', MG_MEMORY_TOKEN_FILE: tokenFile });
  try {
    const token = fs.readFileSync(tokenFile, 'utf8').trim();
    assert.match(token, /^[0-9a-f]{64}$/, 'the service made a random token and stored it');
    assert.equal(fs.statSync(tokenFile).mode & 0o777, 0o600, 'only the owner can read the file');
    const health = await request(svc.port, { pathname: '/health' });
    assert.equal(health.status, 200, '/health needs no token');
    assert.equal(health.body.auth, 'token', 'and says a token is asked for, without saying which');
    assert.ok(!JSON.stringify(health.body).includes(token), 'the token is never shown');
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    const post = (headers) => request(svc.port, { method: 'POST', pathname: '/mcp', headers: { 'Content-Type': 'application/json', ...headers }, body });
    const none = await post({});
    assert.equal(none.status, 401);
    assert.equal((await post({ Authorization: 'Bearer wrong' })).status, 401);
    assert.equal((await post({ Authorization: `Basic ${token}` })).status, 401, 'only the Bearer scheme counts');
    const ok = await post({ Authorization: `Bearer ${token}` });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.result.tools.some((t) => t.name === 'memory_search'));
    assert.equal((await request(svc.port, { pathname: '/mcp' })).status, 401, 'a wrong method without a token is a 401 too: nothing is learned about /mcp');
  } finally { await svc.stop(); f.clean(); }
});

test('MG_MEMORY_AUTH=off turns the token off, and MG_MEMORY_TOKEN sets it without any file', async () => {
  const f = fixture();
  const off = await startService(f, { MG_MEMORY_AUTH: 'off' });
  try {
    assert.equal((await rpc(off.port, 'tools/list')).status, 200, 'no token needed');
    assert.equal((await request(off.port, { pathname: '/health' })).body.auth, 'off');
  } finally { await off.stop(); }
  const tokenFile = path.join(f.tmp, 'never-written');
  const withEnv = await startService(f, { MG_MEMORY_AUTH: '', MG_MEMORY_TOKEN: 'from-the-environment', MG_MEMORY_TOKEN_FILE: tokenFile });
  try {
    const post = (headers) => request(withEnv.port, { method: 'POST', pathname: '/mcp', headers: { 'Content-Type': 'application/json', ...headers }, body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
    assert.equal((await post({})).status, 401);
    assert.equal((await post({ Authorization: 'Bearer from-the-environment' })).status, 200);
    assert.equal(fs.existsSync(tokenFile), false, 'a token given by the environment creates no file');
  } finally { await withEnv.stop(); f.clean(); }
});
