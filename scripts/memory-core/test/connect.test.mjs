// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, H1 and the stdio default): `mg memory connect` tells a person how to point an agent at the server.
// living-docs-exempt — test of scripts/memory-core/connect.mjs and `mg memory connect`, no docs/features doc tracks it.
//
// Measured 2026-12-01 before this existed: the documented command stopped at its first agent and registered mg-memory nowhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { connectPlan, HOSTS, defaultUrl, SERVER_PATH, shellQuote } from '../connect.mjs';

const MG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'mg-cli', 'mg.mjs');
const TOKEN = 'a'.repeat(64);
const NODE = '/opt/node/bin/node';

function home({ token = TOKEN, vaults = true } = {}) {
  const h = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-connect-'));
  const dir = path.join(h, '.config', 'memorygrid');
  fs.mkdirSync(dir, { recursive: true });
  if (token) fs.writeFileSync(path.join(dir, 'memory-token'), `${token}\n`, { mode: 0o600 });
  if (vaults) fs.writeFileSync(path.join(dir, 'vaults.yaml'), 'vaults:\n  - name: notes\n    path: .\n');
  return { h, file: path.join(dir, 'memory-token'), env: { HOME: h, XDG_CONFIG_HOME: path.join(h, '.config') } };
}

// ---- stdio: the default -------------------------------------------------------------------------------------------------

test('the default is stdio: the host starts the server itself, so there is no port and no token anywhere in the text', () => {
  const { env } = home();
  for (const host of ['claude-code', 'omp', 'cursor', 'codex']) {
    const p = connectPlan({ host, env, nodePath: NODE });
    const text = p.lines.join('\n');
    assert.equal(p.transport, 'stdio', host);
    assert.ok(!/Authorization|Bearer|token|43818|127\.0\.0\.1/.test(text.replace('no port, no token', '')), `${host}: nothing about a port or a token`);
    assert.ok(text.includes(NODE) && text.includes(SERVER_PATH), `${host}: the node and the server file are named in full, a host has no PATH to rely on`);
  }
});

test('Claude Code stdio: the command from the Claude Code documentation, with -- before the server command, and the same arguments to run', () => {
  const p = connectPlan({ host: 'claude-code', env: home().env, nodePath: NODE });
  assert.equal(p.verified, true);
  assert.ok(p.lines.includes(`claude mcp add --transport stdio mg-memory -- ${NODE} ${SERVER_PATH}`));
  assert.deepEqual(p.apply, { cmd: 'claude', args: ['mcp', 'add', '--transport', 'stdio', 'mg-memory', '--', NODE, SERVER_PATH] });
  assert.deepEqual(p.warnings, []);
});

test('a path with a space is quoted in the text the person pastes, and the arguments that --apply runs stay unquoted', () => {
  const node = '/Applications/MemoryGrid Engine.app/Contents/Resources/node/node';
  const p = connectPlan({ host: 'claude-code', env: home().env, nodePath: node });
  assert.ok(p.lines.includes(`claude mcp add --transport stdio mg-memory -- '${node}' ${SERVER_PATH}`), 'the path with a space is in single quotes');
  assert.deepEqual(p.apply.args.slice(-2), [node, SERVER_PATH], 'the run arguments are the raw path, not the quoted text');
  const omp = connectPlan({ host: 'omp', env: home().env, nodePath: node });
  assert.ok(omp.lines.some((l) => l.startsWith(`/mcp add mg-memory -- '${node}' `)), 'omp text is quoted the same way');
  assert.equal(shellQuote("it's here"), `'it'\\''s here'`, 'a single quote inside is closed, escaped and reopened');
  assert.equal(shellQuote('/plain/path-1.2/node'), '/plain/path-1.2/node', 'a safe path is left as it was');
});

test('omp stdio: /mcp add with -- and the command, nothing this tool can run', () => {
  const p = connectPlan({ host: 'omp', env: home().env, nodePath: NODE });
  assert.equal(p.verified, true);
  assert.equal(p.apply, null);
  assert.ok(p.lines.includes(`/mcp add mg-memory -- ${NODE} ${SERVER_PATH}`));
});

test('a host that was not checked gets command and args in the common shape, and is told so in words', () => {
  const { env } = home();
  for (const host of ['codex', 'cursor', 'cline', 'vscode', 'gemini', 'generic']) {
    assert.equal(HOSTS[host].verified, false, host);
    const p = connectPlan({ host, env, nodePath: NODE });
    const text = p.lines.join('\n');
    assert.equal(p.verified, false);
    assert.match(text, /Not checked against .* own documentation/, host);
    const json = JSON.parse(text.slice(text.indexOf('{')));
    assert.deepEqual(json.mcpServers['mg-memory'], { command: NODE, args: [SERVER_PATH] });
    assert.equal(p.apply, null);
  }
});

test('a server started by a host would index the folder the host is in, so the person is told to make the notes folder first', () => {
  const none = connectPlan({ host: 'claude-code', env: home({ vaults: false }).env, nodePath: NODE });
  assert.match(none.warnings.join(' '), /no vaults file .* treat the folder your agent is started in as your notes.*mg memory init --into/);
  const withEnv = connectPlan({ host: 'claude-code', env: { ...home({ vaults: false }).env, MG_MEMORY_VAULT: '/notes' }, nodePath: NODE });
  assert.deepEqual(withEnv.warnings, []);
});

test('a Node below 22.16 is called out before the host starts the server with it', () => {
  const { env } = home();
  for (const v of ['22.13.0', '22.15.9', '20.19.0', '18.20.8']) assert.match(connectPlan({ host: 'omp', env, nodePath: NODE, nodeVersion: v }).warnings.join(' '), new RegExp(`this Node is ${v.replace(/\./g, '\\.')}; the engine needs 22\\.16`), v);
  for (const v of ['22.16.0', '22.22.0', '24.12.0', '25.0.0']) assert.deepEqual(connectPlan({ host: 'omp', env, nodePath: NODE, nodeVersion: v }).warnings, [], v);
});

// ---- http: the shared service -------------------------------------------------------------------------------------------

test('http, Claude Code: the printed command carries the token by reference, the command that is run carries its value', () => {
  const { h, file } = home();
  const p = connectPlan({ host: 'claude-code', transport: 'http', env: {}, home: h });
  const text = p.lines.join('\n');
  assert.equal(p.transport, 'http');
  assert.match(text, /claude mcp add --transport http mg-memory http:\/\/127\.0\.0\.1:43818\/mcp --header "Authorization: Bearer \$\(cat .*memory-token\)"/);
  assert.ok(text.includes(file));
  assert.ok(!text.includes(TOKEN), 'the secret never reaches what is printed');
  assert.deepEqual(p.apply, { cmd: 'claude', args: ['mcp', 'add', '--transport', 'http', 'mg-memory', 'http://127.0.0.1:43818/mcp', '--header', `Authorization: Bearer ${TOKEN}`] });
  assert.ok(connectPlan({ host: 'claude-code', transport: 'http', env: {}, home: h, showToken: true }).lines.join('\n').includes(`Bearer ${TOKEN}`), '--show-token prints the value');
});

test('http: a token given by the environment is referred to by its variable, never by a file that does not exist', () => {
  const { h } = home({ token: null });
  const p = connectPlan({ host: 'claude-code', transport: 'http', env: { MG_MEMORY_TOKEN: 'from-env' }, home: h });
  assert.match(p.lines.join('\n'), /Bearer \$MG_MEMORY_TOKEN"/);
  assert.ok(!p.lines.join('\n').includes('from-env'));
  assert.equal(p.apply.args.at(-1), 'Authorization: Bearer from-env');
  assert.deepEqual(p.warnings, []);
});

test('http, omp and the unchecked hosts: the /mcp add line, and the common JSON shape that says it was not checked', () => {
  const { h, file } = home();
  const omp = connectPlan({ host: 'omp', transport: 'http', env: {}, home: h });
  assert.equal(omp.apply, null);
  assert.ok(omp.lines.includes(`/mcp add mg-memory --url http://127.0.0.1:43818/mcp --token <the one line in ${file}>`));
  const cursor = connectPlan({ host: 'cursor', transport: 'http', env: {}, home: h });
  const text = cursor.lines.join('\n');
  assert.match(text, /Not checked against Cursor/);
  assert.deepEqual(Object.keys(JSON.parse(text.slice(text.indexOf('{'))).mcpServers['mg-memory']).sort(), ['headers', 'type', 'url']);
  assert.ok(!text.includes(TOKEN));
});

test('http: with the token switched off no header is written, and with no token yet the person is told what to do', () => {
  const off = connectPlan({ host: 'claude-code', transport: 'http', env: { MG_MEMORY_AUTH: 'off' }, home: home().h });
  assert.ok(!off.lines.join('\n').includes('Authorization'));
  assert.ok(!off.apply.args.includes('--header'));
  assert.match(off.warnings.join(' '), /MG_MEMORY_AUTH=off/);
  const none = connectPlan({ host: 'omp', transport: 'http', env: {}, home: home({ token: null }).h });
  assert.ok(!none.lines.join('\n').includes('--token'));
  assert.match(none.warnings.join(' '), /does not exist.*Start the service once/);
});

test('the address follows the port setting or --url, and an unknown host or transport is refused', () => {
  assert.equal(defaultUrl({ MG_MEMORY_HTTP_PORT: '5000' }), 'http://127.0.0.1:5000/mcp');
  assert.ok(connectPlan({ host: 'omp', transport: 'http', env: {}, home: home().h, url: 'http://127.0.0.1:9/mcp' }).lines.join('\n').includes('--url http://127.0.0.1:9/mcp'));
  assert.throws(() => connectPlan({ host: 'nope', env: {} }), /unknown host "nope"\. Known: claude-code, omp/);
  assert.throws(() => connectPlan({ host: 'omp', transport: 'smoke-signals', env: {} }), /transport must be stdio or http/);
});

// ---- the command ----------------------------------------------------------------------------------------------------------

function mg(args, { h, path: PATH = '' } = {}) {
  const r = spawnSync(process.execPath, ['--no-warnings', MG, 'memory', ...args], { env: { HOME: h, PATH, MG_MEMORY_AUTH: '', MG_MEMORY_TOKEN: '', XDG_CONFIG_HOME: path.join(h, '.config') }, encoding: 'utf8', cwd: h });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test('mg memory connect with no host lists the hosts and which were checked, and the two ways to connect', () => {
  const { h } = home();
  const r = mg(['connect'], { h });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /claude-code\s+checked\s/);
  assert.match(r.out, /omp\s+checked\s/);
  assert.match(r.out, /codex\s+NOT checked/);
  assert.match(r.out, /one per session: no port, no token \(default\)/);
  assert.match(r.out, /--http .*asks for an access token/);
});

test('mg memory connect --apply runs the host\'s own command (stdio by default, http with --http), and says so when the host is not installed', () => {
  const { h } = home();
  const bin = path.join(h, 'bin');
  fs.mkdirSync(bin);
  const record = path.join(h, 'args.json');
  fs.writeFileSync(path.join(bin, 'claude'), `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));\n`, { mode: 0o755 });
  const stdio = mg(['connect', 'claude-code', '--apply'], { h, path: bin });
  assert.equal(stdio.code, 0, stdio.err);
  assert.deepEqual(JSON.parse(fs.readFileSync(record, 'utf8')), ['mcp', 'add', '--transport', 'stdio', 'mg-memory', '--', process.execPath, SERVER_PATH]);
  const http = mg(['connect', 'claude-code', '--http', '--apply'], { h, path: bin });
  assert.equal(http.code, 0, http.err);
  assert.ok(!http.out.includes(TOKEN), 'the terminal never shows the token');
  assert.deepEqual(JSON.parse(fs.readFileSync(record, 'utf8')), ['mcp', 'add', '--transport', 'http', 'mg-memory', 'http://127.0.0.1:43818/mcp', '--header', `Authorization: Bearer ${TOKEN}`]);
  const missing = mg(['connect', 'claude-code', '--apply'], { h, path: path.join(h, 'empty') });
  assert.notEqual(missing.code, 0);
  assert.match(missing.err, /`claude` is not on your PATH: run the command above yourself/);
  const noCmd = mg(['connect', 'omp', '--apply'], { h });
  assert.notEqual(noCmd.code, 0);
  assert.match(noCmd.err, /omp has no command this tool can run for you/);
  const wrong = mg(['connect', 'omp', '--url', 'http://127.0.0.1:1/mcp'], { h });
  assert.notEqual(wrong.code, 0);
  assert.match(wrong.err, /--url and --show-token belong to the shared service: add --http/);
});
