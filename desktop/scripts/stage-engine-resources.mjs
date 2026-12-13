#!/usr/bin/env node
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 4, threshold T7); living-docs-exempt — see the plan and docs/decisions/2026-12-04-engine-ships-a-desktop-app.md
//
// Puts into desktop/src-tauri/resources/ what the engine app needs to run on a machine that has only the app:
//   node/node, node/LICENSE   an official Node.js (nodejs.org), checked against a pinned SHA-256 before it is used
//   engine/                   the engine: scripts, templates, package.json, version.txt, licences, node_modules/yaml (no tests)
// `bundle.resources` in src-tauri/tauri.engine.conf.json copies both into the app (Contents/Resources/node, Contents/Resources/engine).
//
// Where the engine comes from: in the private repository, the same export the mirror uses (`scripts/engine-export`, so the leak gate and the allowlist apply)
// into a temporary git repository; in the engine repository, its own root.
//
// Usage: node scripts/stage-engine-resources.mjs [--print-only]   (--print-only: print the plan, write nothing)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..');
const REPO = path.resolve(DESKTOP, '..');
const OUT = path.join(DESKTOP, 'src-tauri', 'resources');

// Node 22 LTS, Apple silicon. The hash is the one nodejs.org publishes in SHASUMS256.txt for this file (read 2026-12-04).
export const NODE_VERSION = 'v22.23.5';
export const NODE_TARBALL = `node-${NODE_VERSION}-darwin-arm64.tar.gz`;
export const NODE_SHA256 = 'e7131995759b61a0170b646010d2ad35a5d37b4cb0d471f3e8317eac6f742f3d';
const NODE_URL = `https://nodejs.org/dist/${NODE_VERSION}/${NODE_TARBALL}`;
const CACHE = path.join(os.homedir(), '.cache', 'memorygrid-engine-app');

const ENGINE_ITEMS = ['scripts', 'templates', '.agents', 'package.json', 'version.txt', 'LICENSE', 'THIRD_PARTY.md'];

export function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** True for a path that must not go into the app: tests of the engine and the folders of a checkout that are not the engine's. */
export function skipped(relative) {
  const parts = relative.split(path.sep);
  return parts.includes('test') || parts.includes('tests') || parts.includes('.git') || parts.includes('node_modules');
}

async function ensureNodeTarball() {
  fs.mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, NODE_TARBALL);
  if (!fs.existsSync(file)) {
    console.log(`downloading ${NODE_URL}`);
    const res = await fetch(NODE_URL);
    if (!res.ok) throw new Error(`could not download Node: HTTP ${res.status}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const got = sha256(file);
  if (got !== NODE_SHA256) {
    fs.rmSync(file, { force: true });
    throw new Error(`the Node tarball does not match the pinned SHA-256 (got ${got}, want ${NODE_SHA256}); it was deleted, nothing was staged`);
  }
  return file;
}

function stageNode(tarball) {
  const dest = path.join(OUT, 'node');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  const top = `node-${NODE_VERSION}-darwin-arm64`;
  execFileSync('tar', ['-xzf', tarball, '-C', dest, '--strip-components=2', `${top}/bin/node`]);
  execFileSync('tar', ['-xzf', tarball, '-C', dest, '--strip-components=1', `${top}/LICENSE`]);
  fs.chmodSync(path.join(dest, 'node'), 0o755);
}

/** The folder that holds the engine: the repository root when it is the engine repository, else a fresh export of the private repository. */
function engineSource() {
  const exporter = path.join(REPO, 'scripts', 'engine-export', 'export-engine.mjs');
  if (!fs.existsSync(exporter)) return { root: REPO, cleanup: () => {} };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-stage-'));
  execFileSync('git', ['init', '-q', tmp]);
  execFileSync(process.execPath, ['--no-warnings', exporter, '--target', tmp, '--source', REPO, '--apply', '--allow-dirty'], { stdio: ['ignore', 'ignore', 'inherit'] });
  return { root: tmp, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

function stageEngine() {
  const { root, cleanup } = engineSource();
  try {
    const dest = path.join(OUT, 'engine');
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(dest, { recursive: true });
    for (const item of ENGINE_ITEMS) {
      const from = path.join(root, item);
      if (!fs.existsSync(from)) continue;
      fs.cpSync(from, path.join(dest, item), { recursive: true, dereference: true, filter: (src) => !skipped(path.relative(root, src)) });
    }
    // The one dependency of the engine (package.json "dependencies": yaml). It is taken from the checkout that is being built.
    const yaml = path.join(REPO, 'node_modules', 'yaml');
    if (!fs.existsSync(yaml)) throw new Error('node_modules/yaml is missing: run `pnpm install` in the repository root first');
    fs.cpSync(yaml, path.join(dest, 'node_modules', 'yaml'), { recursive: true, dereference: true });
    if (!fs.existsSync(path.join(dest, 'scripts', 'mg-cli', 'mg.mjs'))) throw new Error('the staged engine has no scripts/mg-cli/mg.mjs');
  } finally {
    cleanup();
  }
}

function size(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) total += fs.statSync(path.join(entry.parentPath, entry.name)).size;
  }
  return total;
}

export async function main(argv = process.argv.slice(2)) {
  if (argv.includes('--print-only')) {
    console.log(JSON.stringify({ out: OUT, node: { version: NODE_VERSION, sha256: NODE_SHA256, url: NODE_URL }, engineItems: ENGINE_ITEMS }, null, 2));
    return;
  }
  const tarball = await ensureNodeTarball();
  fs.mkdirSync(OUT, { recursive: true });
  stageNode(tarball);
  stageEngine();
  const mb = (n) => (n / 1048576).toFixed(1);
  console.log(`staged into ${OUT}: node ${mb(size(path.join(OUT, 'node')))} MB, engine ${mb(size(path.join(OUT, 'engine')))} MB`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`stage-engine-resources: ${e.message}`);
    process.exit(1);
  });
}
