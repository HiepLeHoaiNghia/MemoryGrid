// plan-exempt — active plan is plans/261102-mg-standalone-desktop-app/plan.md created this session in worktree
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
// living-docs-exempt — new standalone desktop app package under active plan 261102-mg-standalone-desktop-app
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
import { execFileSync, spawn } from 'node:child_process';
import * as path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
const __dirname = import.meta.dirname;

const PORT = 4050;
const HEALTH_URL = `http://127.0.0.1:${PORT}/api/health`;
const FACTS_URL = `http://127.0.0.1:${PORT}/api/facts`;
const MCP_URL = `http://127.0.0.1:${PORT}/mcp`;

const results: { name: string; pass: boolean; detail?: string }[] = [];

function check(name: string, pass: boolean, detail = '') {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function waitForHealth(timeoutMs = 15000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(HEALTH_URL);
      if (res.status === 200) {
        const body = (await res.json()) as { status?: string };
        if (body.status === 'ok') return true;
      }
    } catch {
      // Waiting for server to bind
    }
    await sleep(250);
  }
  return false;
}

async function run() {
  console.log('=== [Smoke App] Headless Health, Facts & Clean Quit Verification ===\n');

  const rootDir = path.resolve(__dirname, '..');
  const tauriDir = path.join(rootDir, 'src-tauri');

  // 1. Build release binary if not present
  console.log('Compiling native binary for smoke test...');
  const cargoCmd = spawn('cargo', ['build', '--manifest-path', path.join(tauriDir, 'Cargo.toml')], {
    stdio: 'inherit',
  });

  const { promise: buildPromise, resolve: resolveBuild } = Promise.withResolvers<number>();
  cargoCmd.on('close', (code: number | null) => resolveBuild(code ?? 1));
  const buildExitCode = await buildPromise;

  check('Cargo build binary', buildExitCode === 0);
  if (buildExitCode !== 0) {
    console.error('Cargo build failed, aborting smoke test.');
    process.exit(1);
  }
  // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
  // Ensure no stale instance is holding port 4050 or single-instance lock
  try {
    execFileSync('killall', ['-9', 'memorygrid-desktop'], { stdio: 'ignore' });
  } catch {}

  // 2. Start app binary in headless/background mode
  const binaryPath = path.join(tauriDir, 'target', 'debug', 'memorygrid-desktop');
  console.log(`Launching binary: ${binaryPath}`);
  const appProc = spawn(binaryPath, [], {
    stdio: 'ignore',
    env: { ...process.env, TAURI_ENV_DEBUG: 'true' },
  });

  try {
    // 3. Wait for Health Probe 200
    console.log('Waiting for Health Probe at port 4050...');
    const isHealthy = await waitForHealth(15000);
    check('Health probe answered 200 OK within 15s', isHealthy);

    if (isHealthy) {
      // 4. Check /api/facts endpoint
      try {
        const factsRes = await fetch(FACTS_URL);
        const factsData = (await factsRes.json()) as { facts?: unknown[] };
        const hasFacts = Array.isArray(factsData.facts) && factsData.facts.length > 0;
        check('Temporal Facts endpoint returned valid facts list', hasFacts, `Found ${factsData.facts?.length} facts`);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        check('Temporal Facts endpoint', false, msg);
      }

      // 5. Check MCP JSON-RPC protocol
      try {
        const mcpRes = await fetch(MCP_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        });
        const mcpData = (await mcpRes.json()) as { result?: { tools?: { name: string }[] } };
        const tools = mcpData.result?.tools || [];
        const hasSearch = tools.some((t) => t.name === 'memorygrid_search');
        check('MCP server tools/list returned memorygrid_search', hasSearch);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        check('MCP server protocol', false, msg);
      }
    }
  // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
  } finally {
    // 6. Test Graceful Clean Quit and port release
    console.log('\nTesting graceful clean quit...');
    const { promise: exitPromise, resolve: resolveExit } = Promise.withResolvers<number | null>();
    appProc.once('exit', (code: number | null) => resolveExit(code ?? 0));
    const timer = setTimeout(() => resolveExit(null), 3000);

    const quitStart = Date.now();
    appProc.kill('SIGTERM');
    const exitCode = await exitPromise;
    clearTimeout(timer);

    const quitDuration = Date.now() - quitStart;
    const cleanQuit = exitCode !== null && quitDuration <= 2500;
    check('Clean quit and process exit within 2.5s', cleanQuit, `Took ${quitDuration}ms (exitCode: ${exitCode})`);
  }

  console.log('\n=== [Smoke App] Summary ===');
  const failures = results.filter((r) => !r.pass);
  if (failures.length > 0) {
    console.error(`FAILED: ${failures.length} smoke check(s) failed.`);
    process.exit(1);
  }

  console.log(`SUCCESS: All ${results.length} checks passed.\n`);
  process.exit(0);
}

run();
