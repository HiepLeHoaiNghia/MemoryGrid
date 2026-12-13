// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C6 and D2): this is the engine's `mg knowledge`, shipped as scripts/mg-cli/commands/knowledge.mjs.
// It is the command door of scripts/memory-core/notes.mjs (the MCP tools knowledge_create, knowledge_verify and knowledge_stale call the same code). The private
// repository keeps its own, larger `mg knowledge` in that place (problem notes, events, a recall index); the engine has no use for them.
import path from 'node:path';
import { parseArgs } from 'node:util';
import { vaultRoot } from '../../mg-cli/lib/target-root.mjs';
import { createNotes, DEFAULT_STALE_DAYS, NOTE_TYPES } from '../../memory-core/notes.mjs';

const USAGE = `usage:
  mg knowledge create <category> <slug> [--type=${NOTE_TYPES.join('|')}] [--title=<title>] [--summary=<text>] [--body=<text>]
  mg knowledge verify <path>          the shape of a note: frontmatter keys, type, date, lead summary (exit 1 when it fails)
  mg knowledge stale [--days=${DEFAULT_STALE_DAYS}]     notes whose last_updated is older than that; writes nothing`;

export async function runKnowledgeCommand(sub, rest) {
  const root = vaultRoot();
  const notes = createNotes({ root, auditFile: process.env.POLICY_AUDIT_LOG || path.join(root, 'logs', 'policy-audit.jsonl') });
  if (sub === 'create') {
    const { positionals, values } = parseArgs({ args: rest, allowPositionals: true, options: { type: { type: 'string' }, title: { type: 'string' }, summary: { type: 'string' }, body: { type: 'string' } } });
    if (!positionals[0] || !positionals[1]) throw new Error(USAGE);
    const r = notes.knowledgeCreate({ category: positionals[0], slug: positionals[1], type: values.type, title: values.title, summary: values.summary, body: values.body });
    console.log(`created: ${path.join(root, r.path)}`);
    console.log(`next: ${r.next}`);
  } else if (sub === 'verify') {
    const { positionals } = parseArgs({ args: rest, allowPositionals: true });
    if (!positionals[0]) throw new Error(USAGE);
    // The notes folder may be given as an absolute path, as `mg knowledge create` printed it.
    const rel = path.isAbsolute(positionals[0]) ? path.relative(root, positionals[0]) : positionals[0];
    const r = notes.knowledgeVerify({ path: rel });
    console.log(`${r.decision}: ${r.path}`);
    for (const m of r.missing) console.log(`  - ${m}`);
    if (r.decision === 'FAIL') process.exitCode = 1;
  } else if (sub === 'stale') {
    const { values } = parseArgs({ args: rest, allowPositionals: false, options: { days: { type: 'string' } } });
    const r = notes.knowledgeStale({ days: values.days === undefined ? DEFAULT_STALE_DAYS : Number(values.days) });
    for (const s of r.stale) console.log(`${s.path} :: ${s.age_days} days since last_updated`);
    console.log(`stale ${r.count} (older than ${r.days} days) · missing or invalid last_updated ${r.missing_or_invalid_last_updated} · checked ${r.checked}`);
  } else {
    throw new Error(`unknown "mg knowledge" subcommand: ${sub}\n${USAGE}`);
  }
}
