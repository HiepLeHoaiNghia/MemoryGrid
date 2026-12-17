#!/usr/bin/env node
// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, D1): this is the engine's `mg`, shipped as scripts/mg-cli/mg.mjs. The private repository keeps a
// 300-line entry point with the usage text of 40 command groups; the engine has three, and each prints only its own usage.
import '../memory-core/quiet-sqlite-warning.mjs'; // plan 261212-engine-oss-launch (Phase 6): first, so it is in place before node:sqlite loads
import { GROUPS, helpText, loadGroup, usageText } from './commands/registry.mjs';
import { MIN_NODE_TEXT, nodeTooOld } from '../memory-core/node-min.mjs'; // plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 4): no SQLite import in it, so it can run on an old Node

if (nodeTooOld(process.versions.node)) {
  console.error(`mg needs Node ${MIN_NODE_TEXT} or newer, and this is Node ${process.versions.node}. Install a newer Node and run it again.`);
  process.exit(1);
}

async function main() {
  const [, , group, sub, ...rest] = process.argv;
  if (group === '--version' || group === '-v') { // plan-exempt — plans/261218-version-flag/plan.md (Phase 1, T2): `memorygrid --version` said "unknown command group"
    const { versionLine } = await import('./lib/version.mjs');
    const { INSTALL_ROOT } = await import('./lib/target-root.mjs');
    console.log(versionLine(INSTALL_ROOT));
    process.exit(0);
  }
  if (!group || group === 'help' || group === '--help' || group === '-h') {
    console.log(helpText());
    process.exit(group ? 0 : 1);
  }
  const entry = await loadGroup(group);
  if (!entry) {
    console.error(`unknown command group: ${group}\n\n${helpText()}`);
    process.exit(1);
  }
  const asksHelp = sub === '--help' || sub === '-h';
  if (asksHelp || (!sub && !GROUPS[group].bare)) {
    (sub ? console.log : console.error)(`${group}: ${GROUPS[group].desc}\n\nUsage:\n${usageText(group)}`);
    process.exit(sub ? 0 : 1);
  }
  try {
    await entry.run(sub, rest);
  } catch (err) {
    console.error(`mg: ${err.message}`);
    process.exit(1);
  }
}

main();
