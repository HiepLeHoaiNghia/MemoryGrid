// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 4): the file a host runs to start the memory server. It checks the Node version first.
// living-docs-exempt — launcher in scripts/memory-core; serve.test.mjs covers it.
//
// Why a launcher: the server imports node:sqlite at the top. On a Node older than 22.13 that import fails while the module graph is linked, before a line of the
// server runs, so the server file cannot say anything: the host's log shows "No such built-in module: node:sqlite" and a stack trace (measured 2026-12-01). This file
// imports nothing that needs SQLite, so it can say what is wrong in one line, and only then loads the server.
import './quiet-sqlite-warning.mjs'; // plan 261212-engine-oss-launch (Phase 6): first, so it is in place before the server loads node:sqlite
import { MIN_NODE_TEXT, nodeTooOld } from './node-min.mjs';

if (nodeTooOld(process.versions.node)) {
  console.error(`mg-memory needs Node ${MIN_NODE_TEXT} or newer, and this is Node ${process.versions.node} (${process.execPath}). Install a newer Node, then restart your agent. Older versions have no built-in SQLite, or one without full-text search.`);
  process.exit(1);
}

const { main } = await import('./mcp-server.mjs');
await main();
