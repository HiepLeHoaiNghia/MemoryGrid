// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, E1): the oldest Node the engine runs on, written once.
// living-docs-exempt — module of scripts/memory-core; node-min.test.mjs checks that every place that names the number agrees with it.
//
// Measured 2026-12-01, the engine test suite on Node 22.5 to 22.22 and 24: before 22.13 `node:sqlite` is missing without a flag; 22.13 to 22.15 have it but
// the SQLite inside has no FTS5, so keyword search fails ("no such module: fts5"); 22.16.0 is the first that passes, twice. The installer used to ask for
// Node 24, a script comment said 22.5, the README said nothing: three numbers for one fact.
export const MIN_NODE = [22, 16];
export const MIN_NODE_TEXT = `${MIN_NODE[0]}.${MIN_NODE[1]}`;

/** True when `version` (like "22.14.0") is older than the minimum. */
export function nodeTooOld(version) {
  const [major, minor] = String(version).split('.').map(Number);
  return major < MIN_NODE[0] || (major === MIN_NODE[0] && minor < MIN_NODE[1]);
}

/** What to tell a person whose Node has `node:sqlite` but no FTS5; any other error comes back as it was. */
export function explainSqliteError(error, version = process.versions.node) {
  if (/no such module: fts5/i.test(String(error?.message))) {
    return new Error(`this Node (${version}) has a SQLite without FTS5, which keyword search needs. Use Node ${MIN_NODE_TEXT} or newer.`, { cause: error });
  }
  return error;
}
