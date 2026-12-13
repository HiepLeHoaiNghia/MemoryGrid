// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, owner's request of 2026-12-02): the by-hand door to the memory tools. The agent calls the MCP tools; a person can
// see which tools there are and call the same ones from a shell, and gets the same answers because the same code runs.
// living-docs-exempt — module of scripts/memory-core; documented in docs/memory-contract.md next to the tools.
//
// Measured 2026-12-02 before this existed: of the 12 tools, only knowledge and learned had a command (`mg knowledge`, `mg learned`); search, get, capture and the facts could be reached
// only through an agent, and nothing listed the tools for a person.
import { parseArgs } from 'node:util';
import { TOOLS, OPTIONAL_TOOLS, callTool } from './mcp-server.mjs';
import { openFromEnv } from './vaults.mjs';

/** The tools as a person reads them: name, whether it writes, what it is for. `needs` is a wiring detail of the server and stays out. */
export function catalogue() {
  return [...TOOLS, ...OPTIONAL_TOOLS].map(({ needs, ...t }) => ({
    name: t.name,
    access: t.annotations?.readOnlyHint ? 'read' : 'write',
    title: t.title,
    always_loaded: Boolean(t._meta?.['anthropic/alwaysLoad']),
    description: t.description,
    parameters: t.inputSchema,
  }));
}

export function toolsLines(cat = catalogue()) {
  const w = Math.max(...cat.map((t) => t.name.length));
  return [
    `${cat.length} tools an agent can call through the MCP server "mg-memory". read: changes nothing. write: adds notes to the first writable vault, through the secret scan (memory_reindex only refreshes the search index, which can be rebuilt).`,
    '',
    ...cat.map((t) => `  ${t.name.padEnd(w)}  ${t.access.padEnd(5)}  ${t.title}`),
    '',
    'mg memory tools <name> shows one tool in full. The by-hand commands: mg memory search | get | capture | kg | reindex, mg knowledge, mg learned.',
  ];
}

export function oneToolLines(t) {
  const props = Object.entries(t.parameters?.properties ?? {});
  const required = new Set(t.parameters?.required ?? []);
  return [
    `${t.name}  (${t.access})  ${t.title}`,
    '',
    t.description,
    '',
    props.length ? 'parameters:' : 'no parameters',
    ...props.map(([k, v]) => `  ${k}${required.has(k) ? ' (required)' : ''}: ${v.type ?? 'any'}${v.description ? ` - ${v.description}` : ''}`),
  ];
}

const clip = (s, n = 110) => { const one = String(s ?? '').replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n - 1)}…` : one; };

/** The reply of a tool as a person reads it. `value` is the parsed first block of the tool result. */
export function format(name, value) {
  if (name === 'memory_search') {
    if (!value.length) return ['no note found'];
    return value.map((r) => `${r.path}  [${r.match}${r.coverage === null ? '' : ` ${r.coverage}`}]  ${clip(r.snippet)}`);
  }
  if (name === 'memory_get') {
    if (!value) return ['not found'];
    return [value.content, ...(value.truncated ? [`\n(shown ${value.offset}-${value.next_offset} of ${value.total_chars} characters; the rest: --offset=${value.next_offset})`] : [])];
  }
  if (name === 'memory_capture') {
    const out = [value.saved ? `saved: ${value.path}` : `already saved: ${value.path}`];
    for (const s of value.similar ?? []) out.push(`similar: ${s.path}  (${s.overlap} of its words)`);
    return out;
  }
  if (name === 'memory_kg_add') return [`recorded: ${value.path}${value.id ? ` (${value.id})` : ''}`];
  if (name === 'memory_kg_query') {
    if (!value.facts?.length) return [`no facts about "${value.entity}"`];
    return [...value.facts.map((f) => `${f.subject} ${f.predicate} ${f.object}${f.valid_from || f.valid_to ? `  (${f.valid_from ?? '…'} to ${f.valid_to ?? 'now'})` : ''}${f.current ? '  [current]' : ''}`), `${value.count ?? value.facts.length} fact(s)`];
  }
  if (name === 'memory_kg_invalidate') return [`ended: ${value.updated} fact(s)`];
  if (name === 'memory_reindex') return [`indexed ${value.indexed ?? 0}, removed ${value.removed ?? 0}, skipped ${value.skipped ?? 0}`];
  return [JSON.stringify(value, null, 2)];
}

/** The answer of a by-hand op that is not one of the 11 tools, as a person reads it. */
export function formatDirect(name, value) {
  if (name === 'kg_list') {
    if (!value.facts?.length) return ['no facts recorded'];
    return [...value.facts.map((f) => `${f.subject} ${f.predicate} ${f.object}  (${f.valid_from ?? '…'} to ${f.valid_to ?? 'now'})${f.current ? '  [current]' : ''}`), `${value.count} fact(s)`];
  }
  return [JSON.stringify(value, null, 2)];
}

/** Opens the vaults the same way the server does, brings the index up to date, runs `fn`, closes. */
export async function withBackend(fn, { env = process.env, err = console.error } = {}) {
  const backend = await openFromEnv(env);
  try {
    if (backend.indexedFiles() === 0) err('building the index for the first time; a large vault takes a while');
    await backend.reindex({});
    return await fn(backend);
  } finally {
    await backend.close();
  }
}

const OPS = {
  search: { tool: 'memory_search', usage: 'mg memory search <words...> [--limit=10] [--path-prefix=<folder>] [--json]', options: { limit: { type: 'string' }, 'path-prefix': { type: 'string' } }, args: (p, v) => ({ query: p.join(' '), ...(v.limit ? { limit: Number(v.limit) } : {}), ...(v['path-prefix'] ? { path_prefix: v['path-prefix'] } : {}) }), need: (p) => p.length > 0 },
  get: { tool: 'memory_get', usage: 'mg memory get <path> [--offset=0] [--max-chars=20000] [--json]', options: { offset: { type: 'string' }, 'max-chars': { type: 'string' } }, args: (p, v) => ({ path: p[0], ...(v.offset ? { offset: Number(v.offset) } : {}), ...(v['max-chars'] ? { max_chars: Number(v['max-chars']) } : {}) }), need: (p) => p.length === 1 },
  capture: { tool: 'memory_capture', usage: 'mg memory capture <text...> [--kind=note|decision|fact] [--title=<title>] [--source=<where from>] [--json]', options: { title: { type: 'string' }, source: { type: 'string' }, kind: { type: 'string' } }, args: (p, v) => ({ text: p.join(' '), ...(v.kind ? { kind: v.kind } : {}), ...(v.title ? { title: v.title } : {}), ...(v.source ? { source: v.source } : {}) }), need: (p) => p.length > 0 },
  reindex: { tool: 'memory_reindex', usage: 'mg memory reindex [--json]', options: {}, args: () => ({}), need: () => true },
  'kg add': { tool: 'memory_kg_add', usage: 'mg memory kg add <subject> <predicate> <object> [--from=YYYY-MM-DD] [--to=YYYY-MM-DD] [--json]', options: { from: { type: 'string' }, to: { type: 'string' } }, args: (p, v) => ({ subject: p[0], predicate: p[1], object: p[2], ...(v.from ? { valid_from: v.from } : {}), ...(v.to ? { valid_to: v.to } : {}) }), need: (p) => p.length === 3 },
  'kg query': { tool: 'memory_kg_query', usage: 'mg memory kg query <entity> [--as-of=YYYY-MM-DD] [--json]', options: { 'as-of': { type: 'string' } }, args: (p, v) => ({ entity: p[0], ...(v['as-of'] ? { as_of: v['as-of'] } : {}) }), need: (p) => p.length === 1 },
  'kg invalidate': { tool: 'memory_kg_invalidate', usage: 'mg memory kg invalidate <subject> <predicate> <object> [--ended=YYYY-MM-DD] [--json]', options: { ended: { type: 'string' } }, args: (p, v) => ({ subject: p[0], predicate: p[1], object: p[2], ...(v.ended ? { ended: v.ended } : {}) }), need: (p) => p.length === 3 },
  'kg list': { direct: 'kg_list', usage: 'mg memory kg list [--json]', options: {}, args: () => ({}), need: () => true },
};
export const MANUAL_OPS = Object.keys(OPS);
export const manualUsage = () => MANUAL_OPS.map((k) => OPS[k].usage);

/**
 * `mg memory <op>` for the ops above. Runs the tool exactly as an agent's call would (same validation, same write gate, same answers) and prints it for a person, or as the
 * tool's own JSON with --json. Returns the exit code; a refusal says why on stderr.
 */
export async function runManual(op, rest, io = {}) {
  const spec = OPS[op];
  if (!spec) throw new Error(`unknown operation "${op}"`);
  const out = io.out ?? console.log;
  const err = io.err ?? console.error;
  const { positionals, values } = parseArgs({ args: rest, allowPositionals: true, options: { ...spec.options, json: { type: 'boolean' } } });
  if (!spec.need(positionals)) throw new Error(`usage: ${spec.usage}`);
  return withBackend(async (backend) => {
    if (spec.direct) {
      // Not one of the 11 tools: the backend answers it directly (a backend without the method says so instead of failing in an odd place).
      if (typeof backend[spec.direct] !== 'function') { err(`this backend cannot do "${op}"`); return 1; }
      const value = await backend[spec.direct]();
      if (values.json) { out(JSON.stringify(value)); return 0; }
      for (const line of formatDirect(spec.direct, value)) out(line);
      return 0;
    }
    const result = await callTool(backend, spec.tool, spec.args(positionals, values));
    const textOf = result.content?.[0]?.text ?? '';
    if (result.isError) {
      err(textOf);
      return 1;
    }
    if (spec.tool === 'memory_get' && JSON.parse(textOf) === null) {
      err(`not found: ${positionals[0]}`);
      return 1;
    }
    if (values.json) {
      out(textOf);
      return 0;
    }
    for (const line of format(spec.tool, JSON.parse(textOf))) out(line);
    return 0;
  }, { env: io.env ?? process.env, err });
}
