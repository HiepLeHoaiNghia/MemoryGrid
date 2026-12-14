// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 6, first contact of a new user). living-docs-exempt — module of scripts/memory-core, covered by tests/mg-cli/quiet-sqlite-warning.test.mjs.
//
// node:sqlite is the engine's one built-in store and Node still marks it experimental, so every command and the memory server printed "ExperimentalWarning: SQLite is an experimental feature
// and might change at any time" and a hint to run with --trace-warnings. The user can do nothing about it. This module, imported FIRST by each entry point (an ES module runs its imports in
// order, so it is in place before node:sqlite is loaded), drops that one warning and nothing else: any other warning, including another experimental feature, prints as before.
if (!process.emitWarning.__mgQuietSqlite) {
  const original = process.emitWarning;
  const quiet = function emitWarning(warning, ...args) {
    const type = typeof args[0] === 'string' ? args[0] : args[0]?.type;
    const text = typeof warning === 'string' ? warning : warning?.message;
    if (type === 'ExperimentalWarning' && typeof text === 'string' && text.startsWith('SQLite is an experimental feature')) return undefined;
    return Reflect.apply(original, this, [warning, ...args]);
  };
  quiet.__mgQuietSqlite = true;
  process.emitWarning = quiet;
}
