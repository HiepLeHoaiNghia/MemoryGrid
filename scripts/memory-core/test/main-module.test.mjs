// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3): the memory server starts from any path a person's checkout can have.
// living-docs-exempt — test of scripts/memory-core/mcp-server.mjs, no docs/features doc tracks it.
//
// Found 2026-12-02 running the engine from /tmp (a symlink to /private/tmp on macOS): the server started, answered nothing and printed nothing. The cause was a comparison of
// import.meta.url with "file://" + argv[1]; a URL encodes a space as %20 and a non-ASCII letter as percent escapes, and Node resolves a symlink in the script path.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainModule } from '../mcp-server.mjs';

const REAL_SERVER = fileURLToPath(new URL('../mcp-server.mjs', import.meta.url));

/** Starts the server from `scriptPath`, sends one ping and says whether it answered within 5 seconds. */
function answers(scriptPath, cwd) {
  return new Promise((resolve) => {
    const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-main-'));
    const child = spawn(process.execPath, ['--no-warnings', scriptPath], { cwd, env: { ...process.env, XDG_CONFIG_HOME: path.join(home, 'cfg'), MG_MEMORY_VAULT: home, MG_MEMORY_DATA: path.join(home, 'data'), MG_MEMORY_EMBED_MODEL: '' }, stdio: ['pipe', 'pipe', 'ignore'] });
    let heard = false;
    const done = (v) => { clearTimeout(timer); child.kill(); fs.rmSync(home, { recursive: true, force: true }); resolve(v); };
    const timer = setTimeout(() => done(false), 5000);
    child.stdout.on('data', (d) => { if (String(d).includes('"id":1')) { heard = true; done(true); } });
    child.on('exit', () => { if (!heard) done(false); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`);
  });
}

/** The server and what it imports, copied under parent/name, so that the path of the copy is the one under test. The packages are linked, not copied. */
function installAt(parent, name) {
  const dir = path.join(parent, name);
  const repo = path.resolve(path.dirname(REAL_SERVER), '..', '..');
  const copy = (rel) => fs.cpSync(path.join(repo, rel), path.join(dir, rel), { recursive: true, filter: (src) => !/[\\/]test$/.test(src) });
  fs.mkdirSync(dir, { recursive: true });
  for (const rel of ['scripts/memory-core', 'scripts/policy-checks/lib']) copy(rel);
  let up = repo;
  while (!fs.existsSync(path.join(up, 'node_modules', 'yaml')) && path.dirname(up) !== up) up = path.dirname(up);
  fs.symlinkSync(path.join(up, 'node_modules'), path.join(dir, 'node_modules'));
  return path.join(dir, 'scripts', 'memory-core', 'mcp-server.mjs');
}

test('isMainModule: the same file by different spellings, and not another file', () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-ismain-')));
  try {
    const dir = path.join(tmp, 'Jane Doe', 'Hiệp');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 's.mjs');
    fs.writeFileSync(file, '');
    const link = path.join(tmp, 'link.mjs');
    fs.symlinkSync(file, link);
    assert.equal(isMainModule(pathToFileURL(file).href, file), true, 'a space and a non-ASCII letter');
    assert.equal(isMainModule(pathToFileURL(file).href, link), true, 'a symlink to the script');
    assert.equal(isMainModule(pathToFileURL(file).href, path.join(tmp, 'other.mjs')), false, 'a file that does not exist');
    assert.equal(isMainModule(pathToFileURL(file).href, undefined), false, 'no script (node -e)');
    assert.equal(`file://${file}` === pathToFileURL(file).href, false, 'the old comparison: this is why it failed');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the server answers when started from a path with a space, with a non-ASCII letter, and through a symlink', async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-start-')));
  try {
    const spaced = installAt(tmp, 'Jane Doe/memory grid');
    assert.equal(await answers(spaced, tmp), true, 'a space in the path');
    const viet = installAt(tmp, 'Hiệp/engine');
    assert.equal(await answers(viet, tmp), true, 'a non-ASCII letter in the path');
    fs.symlinkSync(path.join(tmp, 'Jane Doe', 'memory grid'), path.join(tmp, 'checkout'));
    assert.equal(await answers(path.join(tmp, 'checkout', 'scripts', 'memory-core', 'mcp-server.mjs'), tmp), true, 'a symlink in the path');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 4). The other half of the launcher, the one-line message on a Node that is too old, was run by hand on
// real Node 20.19.0, 22.12.0 and 22.14.0 on 2026-12-02 (exit 1, one line); a test cannot swap the Node it runs on.
test('the launcher serve.mjs starts the server and answers, from a path with a space too', async () => {
  assert.equal(await answers(fileURLToPath(new URL('../serve.mjs', import.meta.url)), os.tmpdir()), true);
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-serve-')));
  try {
    const spaced = installAt(tmp, 'Jane Doe/memory grid').replace(/mcp-server\.mjs$/, 'serve.mjs');
    assert.equal(await answers(spaced, tmp), true);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
