#!/usr/bin/env node
// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 4, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
//
// Runs the memory-contract conformance cases against one backend.
//   node scripts/memory-core/conformance/run.mjs --backend scripts/memory-core/tier0/index.mjs
// The backend module must export `createBackend({ vaultRoot, dataDir })` returning
// { search, get, reindex, capabilities } (sync or async) and optionally `close()`.
// Exit code 1 when any case fails.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { isMainModule } from '../is-main.mjs';
import { CASES, FIXTURE, KNOWN_CAPABILITIES, VERIFIED_CAPABILITIES, settled } from './cases.mjs';
import { CAPTURE_CASES } from './cases-capture.mjs';
import { KG_CASES } from './cases-kg.mjs';

/** The capability suites, keyed by the capability that switches them on. */
export const CAPABILITY_SUITES = { capture: CAPTURE_CASES, kg: KG_CASES };

/** Capabilities a backend declares, read once from a throw-away backend on the fixture vault. */
async function declaredCapabilities(createBackend) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-conformance-probe-'));
  const vault = path.join(tmp, 'vault');
  for (const [rel, body] of Object.entries(FIXTURE)) {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), body);
  }
  let b;
  try {
    b = await createBackend({ vaultRoot: vault, dataDir: path.join(tmp, 'data') });
    return (await b.capabilities()).capabilities || [];
  } finally {
    try { await b?.close?.(); } catch { /* best effort */ }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Runs the core cases, then the suite of every capability the backend declares. Returns
 * { results: [{id, name, suite, ok, error?}], unverified: string[] } where `unverified` lists declared capabilities that
 * have no cases (today only `hub`).
 */
export async function runConformance(createBackend, { only } = {}) {
  const results = [];
  let unverified = [];
  const declared = await declaredCapabilities(createBackend);
  const cases = [...CASES.map((c) => ({ ...c, suite: 'core' })), ...declared.flatMap((cap) => (CAPABILITY_SUITES[cap] || []).map((c) => ({ ...c, suite: cap })))];
  for (const c of cases) {
    if (only && !only.includes(c.id)) continue;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-conformance-'));
    const vault = path.join(tmp, 'vault');
    fs.writeFileSync(path.join(tmp, 'secret.md'), 'SECRET outside the vault\n');
    for (const [rel, body] of Object.entries(FIXTURE)) {
      fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
      fs.writeFileSync(path.join(vault, rel), body);
    }
    const opened = [];
    // Derived data (the index) lives in dataDir, outside the vault.
    const open = async (n) => {
      const b = await createBackend({ vaultRoot: vault, dataDir: path.join(tmp, `data-${n}`) });
      opened.push(b);
      return b;
    };
    try {
      const backend = await open(1);
      await backend.reindex({ full: true });
      await settled(backend);
      await c.run({
        backend,
        vault,
        write: (rel, body) => { fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true }); fs.writeFileSync(path.join(vault, rel), body); },
        remove: (rel) => fs.rmSync(path.join(vault, rel)),
        reopenFresh: () => open(2),
      });
      results.push({ id: c.id, name: c.name, suite: c.suite, ok: true });
      if (c.id === 'capabilities-shape') {
        const caps = (await backend.capabilities()).capabilities || [];
        unverified = caps.filter((x) => KNOWN_CAPABILITIES.includes(x) && !VERIFIED_CAPABILITIES.includes(x));
      }
    } catch (e) {
      results.push({ id: c.id, name: c.name, suite: c.suite, ok: false, error: String(e?.message || e).split('\n')[0].slice(0, 300) });
    } finally {
      for (const b of opened) { try { await b.close?.(); } catch { /* closing is best effort */ } }
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  return { results, unverified };
}

if (isMainModule(import.meta.url, process.argv[1])) {
  const { values: a } = parseArgs({ options: { backend: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' } } });
  if (a.help || !a.backend) {
    console.log('usage: node scripts/memory-core/conformance/run.mjs --backend <module.mjs> [--json]');
    process.exit(a.help ? 0 : 2);
  }
  const mod = await import(pathToFileURL(path.resolve(a.backend)).href);
  const { results, unverified } = await runConformance(mod.createBackend);
  const failed = results.filter((r) => !r.ok);
  if (a.json) console.log(JSON.stringify({ passed: results.length - failed.length, failed: failed.length, unverified, results }, null, 2));
  else {
    for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.id}${r.ok ? '' : `: ${r.error}`}`);
    if (unverified.length) console.log(`note: capabilities without conformance cases (unverified): ${unverified.join(', ')}`);
    console.log(`${results.length - failed.length}/${results.length} passed`);
  }
  process.exit(failed.length ? 1 : 0);
}
