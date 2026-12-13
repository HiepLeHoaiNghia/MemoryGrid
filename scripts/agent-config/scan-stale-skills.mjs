#!/usr/bin/env node
// plan: plans/ms-261129-learn-any-source/plan.md (Phase 3, approved: APPROVE: build ms-261129-learn-any-source). living-docs-exempt — documented in docs/features/extensions/extension-learning/feature.md.
//
// Which skills an agent learned (<vault>/skills-learned/<name>/SKILL.md) are stale? A skill pins what it was learned from (metadata.pinned: a version, a commit or a
// page hash); this script reads the real value and compares. No LLM. Only three probes exist, each with one fixed shape, and a value that could change the shape is refused:
//   cli   `<binary> --version`          (binary is a bare command name: no path, no space, no leading dash)
//   repo  `git ls-remote <url> HEAD`    (url is https and holds no space or shell character)
//   docs  a SHA-256 of the page text    (same url rule)
// An MCP server cannot be probed without starting it, so it is reported `manual`: the agent lists its tools and compares the hash itself.
// The skill must also follow the Agent Skills specification (name, description length, allowed fields) and hold no secret and no path of a person's machine, because it goes into git.
//
// Usage: node scan-stale-skills.mjs [--vault=<dir>]      Exit 1 when a skill is stale, invalid, unpinned or refused; 0 otherwise.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { scanText } from '../policy-checks/lib/secret-scan.mjs';
import { resolveLearnedVault } from './learned-vault.mjs';

const ALLOWED_FIELDS = new Set(['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools']);
const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const BARE_COMMAND = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const SAFE_URL = /^https:\/\/[^\s;|&$`<>"'\\]+$/;
const MACHINE_PATH = /\/(?:Users|home)\/[A-Za-z][\w.-]*\//;
const VERSION = /\d+(?:\.\d+)+/;
const versionOf = (text) => VERSION.exec(String(text))?.[0];

export function parseSkill(text) {
  const m = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  if (!m) return { fields: {}, metadata: {}, error: 'no frontmatter block' };
  let fields;
  try {
    fields = YAML.parse(m[1]) ?? {};
  } catch (e) {
    return { fields: {}, metadata: {}, error: `frontmatter is not valid YAML: ${e.message.split('\n')[0]}` };
  }
  const metadata = Object.fromEntries(Object.entries(fields.metadata && typeof fields.metadata === 'object' ? fields.metadata : {}).map(([k, v]) => [k, String(v)]));
  return { fields, name: fields.name, description: fields.description, compatibility: fields.compatibility, metadata };
}

export function specProblems(dirName, s) {
  const out = [];
  if (s.error) return [s.error];
  const { name, description, compatibility } = s;
  if (typeof name !== 'string' || name === '') out.push('name is required');
  else {
    if (name.length > 64 || !SKILL_NAME.test(name)) out.push(`name "${name}" must be lowercase letters, digits and single hyphens, at most 64 characters`);
    if (name !== dirName) out.push(`name "${name}" must equal the folder name "${dirName}"`);
  }
  if (typeof description !== 'string' || description.trim() === '') out.push('description is required');
  else if (description.length > 1024) out.push(`description is longer than 1,024 characters (${description.length})`);
  if (compatibility !== undefined && String(compatibility).length > 500) out.push('compatibility is longer than 500 characters');
  for (const key of Object.keys(s.fields)) if (!ALLOWED_FIELDS.has(key)) out.push(`unexpected field ${key} (allowed: ${[...ALLOWED_FIELDS].join(', ')})`);
  return out;
}

export function contentProblems(text) {
  const out = scanText(text).findings.map((f) => `secret (${f.rule}) at line ${f.line}`);
  if (MACHINE_PATH.test(text)) out.push('machine path of a person found (a skill goes into git and to other machines)');
  return out;
}

// What the skill says it proved. A page or a repository is read, not run, so a documentation skill may never say `ran`; any kind may say `read-only` (not run yet).
const PROOFS = new Set(['ran', 'read-only']);
const NEVER_RAN = new Set(['docs']);
export function conventionProblems(s) {
  const m = s.metadata || {};
  if (!m.source_kind) return [];
  if (!m.proof) return ['proof is required: ran or read-only'];
  if (!PROOFS.has(m.proof)) return [`proof must be ran or read-only (got "${m.proof}")`];
  return m.proof === 'ran' && NEVER_RAN.has(m.source_kind) ? [`a ${m.source_kind} skill cannot claim proof ran: a page is read, not run`] : [];
}

// One row per kind of source: what must be present, how the real value is read, how it is compared. A new kind is a new row, not a new branch.
const same = {
  cli: (actual, pinned) => versionOf(actual) !== undefined && versionOf(actual) === versionOf(pinned),
  repo: (actual, pinned) => actual.startsWith(pinned) || pinned.startsWith(actual),
  docs: (actual, pinned) => actual === pinned,
};
const KINDS = {
  cli: { field: 'binary', safe: (v) => BARE_COMMAND.test(v) },
  repo: { field: 'url', safe: (v) => SAFE_URL.test(v) },
  docs: { field: 'url', safe: (v) => SAFE_URL.test(v) },
  mcp: { manual: 'an MCP server is checked by listing its tools and comparing the hash' },
  // plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer): an app or a service has no pin to compare; `mg tools` probes its bundle and health URL.
  app: { manual: 'an app is not probed by this scan; mg tools checks its bundle and health URL' },
  service: { manual: 'a service is not probed by this scan; mg tools checks its health URL' },
};

export async function staleness(s, probe) {
  const m = s.metadata || {};
  const kind = KINDS[m.source_kind];
  if (kind?.manual) return { status: 'manual', detail: kind.manual };
  if (!kind || !m.pinned || !m[kind.field]) return { status: 'unpinned', detail: `needs source_kind (${Object.keys(KINDS).join('/')}), ${kind?.field ?? 'its source'} and pinned` };
  if (!kind.safe(m[kind.field])) return { status: 'refused', detail: `${kind.field} "${m[kind.field]}" is not a form the scan runs` };
  let actual;
  try {
    actual = String(await probe(m.source_kind, s) ?? '').trim();
  } catch (e) {
    return { status: 'error', detail: String(e.message).split('\n')[0] };
  }
  if (actual === '') return { status: 'error', detail: 'the probe returned nothing' };
  return same[m.source_kind](actual, m.pinned.trim()) ? { status: 'fresh', detail: actual } : { status: 'stale', detail: `pinned ${m.pinned}, now ${actual}` };
}

const PROBES = {
  cli: (m) => execFileSync(m.binary, ['--version'], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] }).split('\n')[0],
  repo: (m) => execFileSync('git', ['ls-remote', m.url, 'HEAD'], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] }).split(/\s/)[0],
  docs: async (m) => {
    const res = await fetch(m.url, { signal: AbortSignal.timeout(20_000), redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return crypto.createHash('sha256').update(await res.text()).digest('hex');
  },
};
export const defaultProbe = (kind, s) => PROBES[kind](s.metadata);

export async function scanDir(dir, { probe = defaultProbe } = {}) {
  const rows = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (!(entry.isDirectory() || (entry.isSymbolicLink() && fs.statSync(full, { throwIfNoEntry: false })?.isDirectory()))) continue;
    const file = path.join(full, 'SKILL.md');
    if (!fs.existsSync(file)) {
      rows.push({ name: entry.name, status: 'invalid', problems: ['no SKILL.md'] });
      continue;
    }
    const text = fs.readFileSync(file, 'utf8');
    const s = parseSkill(text);
    const problems = [...specProblems(entry.name, s), ...conventionProblems(s), ...contentProblems(text)];
    rows.push(problems.length ? { name: entry.name, status: 'invalid', problems } : { name: entry.name, ...(await staleness(s, probe)) });
  }
  return rows;
}

async function main(argv) {
  const flag = argv.find((a) => a.startsWith('--vault='))?.slice(8);
  const vault = resolveLearnedVault({ flag });
  const dir = vault && path.join(vault, 'skills-learned');
  if (!dir || !fs.existsSync(dir)) {
    console.log('  No skills-learned folder found (pass --vault=<dir>); nothing to scan.');
    return;
  }
  const rows = await scanDir(dir);
  for (const r of rows) console.log(`  ${r.status.padEnd(9)} ${r.name}${r.detail ? `  ${r.detail}` : ''}${r.problems ? `\n            - ${r.problems.join('\n            - ')}` : ''}`);
  console.log(`  ${rows.length} skill(s): ${rows.filter((r) => r.status === 'fresh').length} fresh.`);
  if (rows.some((r) => !['fresh', 'manual'].includes(r.status))) process.exitCode = 1;
}

const real = (p) => fs.realpathSync(p);
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) await main(process.argv.slice(2));
