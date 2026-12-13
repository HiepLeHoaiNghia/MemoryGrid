// plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 1, approved: APPROVE: build ms-261203-brain-presets): the engine contract v1 is frozen as a snapshot.
//
// The contract is the name of each of the 11 MCP tools and their parameters (name, type, enum, default, minimum, maximum, required). The wording of a description is not in it:
// the wording was measured and tuned on purpose (reports/discoverability-*.md of plan ms-261201-engine-public-ready). A bump of the contract is a deliberate act: change the
// tools, run `node scripts/memory-core/conformance/contract.mjs --write`, raise `version`, and say why in docs/memory-contract.md.
//   node scripts/memory-core/conformance/contract.mjs           prints the contract of the current tools
//   node scripts/memory-core/conformance/contract.mjs --write   writes contract-v1.json next to this file
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS, OPTIONAL_TOOLS } from '../mcp-server.mjs';
import { isMainModule } from '../is-main.mjs';

export const CONTRACT_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'contract-v1.json');
const KEPT = ['type', 'enum', 'default', 'minimum', 'maximum'];

function shapeOf(property) {
  const out = {};
  for (const key of KEPT) if (property[key] !== undefined) out[key] = property[key];
  if (property.items) out.items = shapeOf(property.items);
  return out;
}

/** The contract of a list of tools (the current ones by default): tools and parameters sorted by name, descriptions left out. */
export function contractOf(tools = [...TOOLS, ...OPTIONAL_TOOLS], version = 1) {
  const out = {};
  for (const tool of [...tools].sort((a, b) => a.name.localeCompare(b.name))) {
    const properties = {};
    for (const [name, property] of Object.entries(tool.inputSchema?.properties || {}).sort(([a], [b]) => a.localeCompare(b))) properties[name] = shapeOf(property);
    out[tool.name] = { properties, required: [...(tool.inputSchema?.required || [])].sort() };
  }
  return { version, tools: out };
}

/** The names a feature may not claim: the tools of the contract. */
export function contractToolNames() {
  return Object.keys(JSON.parse(fs.readFileSync(CONTRACT_FILE, 'utf8')).tools);
}

if (isMainModule(import.meta.url, process.argv[1])) {
  const text = `${JSON.stringify(contractOf(), null, 2)}\n`;
  if (process.argv.includes('--write')) {
    fs.writeFileSync(CONTRACT_FILE, text);
    console.log(`wrote ${CONTRACT_FILE}`);
  } else process.stdout.write(text);
}
