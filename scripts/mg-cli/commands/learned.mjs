// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C6 and D2): `mg learned add` is the command door of scripts/memory-core/notes.mjs, the same core that the
// MCP tool learned_add calls. The condition check there counts characters and words instead of matching Vietnamese phrases.
// mg learned add — adds a bullet at the top of learning/learned.md in the notes folder (the first read-write vault, else the install folder: see vaultRoot):
//   - YYYY-MM-DD | domain | text | Condition: ... | Source: ... | Verify: ...
import path from 'node:path';
import { parseArgs } from 'node:util';
import { vaultRoot } from '../lib/target-root.mjs';
import { createNotes } from '../../memory-core/notes.mjs';

export async function runLearnedCommand(sub, rest) {
  if (sub === 'add') {
    const { positionals, values } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { condition: { type: 'string' }, source: { type: 'string' }, verify: { type: 'string' } },
    });
    const [domain, text] = positionals;
    if (!domain || !text) throw new Error('usage: mg learned add <domain> <text> --condition=<text> --source=<text> --verify=<text>');
    if (!values.condition || !values.source || !values.verify) {
      throw new Error('mg learned add requires --condition, --source, and --verify: all 3 fields are mandatory in the learned.md format');
    }
    const root = vaultRoot();
    const notes = createNotes({ root, auditFile: process.env.POLICY_AUDIT_LOG || path.join(root, 'logs', 'policy-audit.jsonl') });
    const r = notes.learnedAdd({ domain, text, condition: values.condition, source: values.source, verify: values.verify });
    console.log(`added: ${r.line.split(' | ').slice(0, 2).join(' | ').slice(2)} to ${path.join(root, r.path)}`);
  } else {
    throw new Error(`unknown "mg learned" subcommand: ${sub}`);
  }
}
