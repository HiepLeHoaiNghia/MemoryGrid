#!/usr/bin/env node
// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 2, rot simulation). living-docs-exempt — measuring tool in scripts/memory-eval.
//
// Does the store keep growing and fill with notes that repeat each other or are no longer true? This replays a seeded 180-day scenario
// (lib/rot-model.mjs) through an MCP server over stdio, the way an agent would use it, and counts what is left (lib/rot-run.mjs).
//
//   node scripts/memory-eval/rot-sim.mjs [--seed 1] [--mode capture|kg] [--policy ignores|follows] [--prune-days 90] [--json]
//   node scripts/memory-eval/rot-sim.mjs --calibrate          how far apart restatements and new facts sit, by word overlap (no server)
//   node scripts/memory-eval/rot-sim.mjs --server "node other-server.mjs"
//
// The server gets an empty vault in a temporary folder and a temporary HOME; nothing of yours is read or written. Vector search is off, so the run is repeatable.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { buildScenario, overlapCalibration, thresholdTable } from './lib/rot-model.mjs';
import { runRotSim, summaryLines } from './lib/rot-run.mjs';

const DAY_MS = 86_400_000;

function parseArgs(argv) {
  const o = { seed: 1, mode: 'capture', policy: 'ignores', pruneDays: null, json: false, calibrate: false, server: null, keep: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (a === '--calibrate') o.calibrate = true;
    else if (a === '--keep') o.keep = true;
    else if (a === '--seed') o.seed = Number(argv[++i]);
    else if (a === '--policy') o.policy = argv[++i];
    else if (a === '--mode') o.mode = argv[++i];
    else if (a === '--prune-days') o.pruneDays = Number(argv[++i]);
    else if (a === '--server') o.server = argv[++i];
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!['ignores', 'follows'].includes(o.policy)) throw new Error('--policy must be ignores or follows');
  if (o.pruneDays !== null && !Number.isInteger(o.pruneDays)) throw new Error('--prune-days must be a whole number of days');
  if (!['capture', 'kg'].includes(o.mode)) throw new Error('--mode must be capture or kg');
  if (!Number.isInteger(o.seed)) throw new Error('--seed must be an integer');
  return o;
}

function stdioClient(command, args, env) {
  const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'ignore'] });
  const waiting = new Map();
  let buf = '';
  let id = 0;
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      const w = waiting.get(m.id);
      if (w) {
        waiting.delete(m.id);
        w(m);
      }
    }
  });
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const mine = ++id;
    const timer = setTimeout(() => { waiting.delete(mine); reject(new Error(`no answer to ${method} in 120 s`)); }, 120_000);
    waiting.set(mine, (m) => { clearTimeout(timer); resolve(m); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: mine, method, params })}\n`);
  });
  const notify = (method) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
  return {
    async start() {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'rot-sim', version: '1' } });
      notify('notifications/initialized');
    },
    async call(name, args) {
      const m = await rpc('tools/call', { name, arguments: args });
      const r = m.result;
      if (!r) return { error: JSON.stringify(m.error) };
      const text = r.content?.[0]?.text ?? '';
      if (r.isError) return { error: text };
      try { return JSON.parse(text); } catch { return text; }
    },
    close() {
      child.stdin.end();
      child.kill();
    },
  };
}

function walkNotes(root) {
  const out = [];
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const next = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) stack.push(next);
      else if (e.name.endsWith('.md')) out.push(next);
    }
  }
  return out.sort();
}

const pct = (x) => `${(100 * x).toFixed(0)}%`;

function printCalibration(seeds) {
  const pooled = { same: [], different: [], sameWeighted: [], differentWeighted: [], samePairs: [] };
  for (const seed of seeds) {
    const c = overlapCalibration(buildScenario(seed));
    for (const k of Object.keys(pooled)) pooled[k].push(...c[k]);
  }
  console.log(`seeds ${seeds.join(', ')}: ${pooled.same.length} restatements and changes, ${pooled.different.length} new facts and one-off notes`);
  console.log('limit | word overlap now: restatements caught, new facts refused wrongly | rare words count more: caught, refused wrongly');
  for (const r of thresholdTable(pooled)) console.log(` ${r.limit.toFixed(2)} | ${pct(r.plainCaught).padStart(4)}  ${pct(r.plainFalseRefusal).padStart(4)}  | ${pct(r.weightedCaught).padStart(4)}  ${pct(r.weightedFalseRefusal).padStart(4)}`);
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.calibrate) {
    printCalibration([1, 2, 3, 4, 5]);
    return;
  }
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rot-sim-')));
  const vault = path.join(tmp, 'vault');
  fs.mkdirSync(vault);
  fs.mkdirSync(path.join(tmp, 'home'));
  const env = { PATH: process.env.PATH, HOME: path.join(tmp, 'home'), MG_MEMORY_VAULT: vault, MG_MEMORY_EMBED_MODEL: '' };
  const [cmd, ...args] = o.server ? o.server.split(' ') : [process.execPath, path.resolve(import.meta.dirname, '../memory-core/serve.mjs')];
  const client = stdioClient(cmd, args, env);
  const t0 = Date.now();
  try {
    await client.start();
    const scenario = buildScenario(o.seed);
    const now = Date.now();
    const savedHash = new Map();
    const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const r = await runRotSim({
      scenario,
      client,
      policy: o.policy,
      mode: o.mode,
      liveNotes: () => walkNotes(vault).map((rel) => ({ path: rel, text: fs.readFileSync(path.join(vault, rel), 'utf8') })),
      onSaved: (saved, e) => {
        // The age of a note is the day it was captured in the scenario, so age-based features (review, prune) see real ages.
        const abs = [path.join(vault, saved), ...walkNotes(vault).filter((rel) => path.basename(rel) === path.basename(saved)).map((rel) => path.join(vault, rel))].find((p) => fs.existsSync(p));
        if (abs) {
          const when = new Date(now - (scenario.days - e.day) * DAY_MS);
          fs.utimesSync(abs, when, when);
          savedHash.set(saved, sha(abs));
        }
      },
      maintenance: o.pruneDays === null ? null : async () => {
        const res = spawnSync(process.execPath, ['--no-warnings', path.resolve(import.meta.dirname, '../mg-cli/mg.mjs'), 'memory', 'prune', '--days', String(o.pruneDays), '--apply', '--json'], { env, encoding: 'utf8' });
        if (res.status !== 0) throw new Error(`mg memory prune failed: ${res.stderr || res.stdout}`);
        return JSON.parse(res.stdout);
      },
    });
    // Everything that went to the archive must come back with the bytes it had when it was written.
    if (fs.existsSync(path.join(vault, '.mg-archive', 'journal.jsonl'))) {
      const archive = await import('../memory-core/archive.mjs');
      const entries = archive.listArchived(vault);
      let exact = 0;
      for (const e of entries) {
        const back = archive.restoreArchived(vault, { path: e.to, apply: true });
        if (back.restored.length && savedHash.get(e.from) === sha(path.join(vault, e.from))) exact += 1;
      }
      r.restoreTotal = entries.length;
      r.restoreExact = exact;
    }
    r.seconds = Math.round((Date.now() - t0) / 1000);
    if (o.json) console.log(JSON.stringify(r, null, 2));
    else {
      for (const l of summaryLines(r)) console.log(l);
      console.log(`took ${r.seconds} s`);
    }
  } finally {
    client.close();
    if (!o.keep) fs.rmSync(tmp, { recursive: true, force: true });
    else console.error(`kept ${tmp}`);
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
