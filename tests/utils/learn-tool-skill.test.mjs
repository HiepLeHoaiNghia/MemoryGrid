// plan: plans/ms-261127-extension-redesign/plan.md (Phase 3, approved: APPROVE: build ms-261127-extension-redesign)
// living-docs-exempt — test of .agents/skills/ext-learn-tool/SKILL.md, the skill that tells an agent how to learn a tool and record it.
//
// The skill is plain text an agent follows, so what can be checked is that the rules decided in the Grill are written in it and that it is a valid
// Agent Skill (name, description of at most 1,024 characters in the third person, a short body). Whether an agent follows it is measured in Phase 5.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = path.join(ROOT, '.agents', 'skills', 'ext-learn-tool', 'SKILL.md');

function load() {
  const text = fs.readFileSync(FILE, 'utf8');
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  assert.ok(m, 'the file must start with a frontmatter block');
  const front = m[1];
  const field = (key) => new RegExp(`^${key}:\\s*(.+(?:\\n  .+)*)`, 'm').exec(front)?.[1].replace(/\n\s+/g, ' ').trim();
  return { front, body: m[2], name: field('name'), description: field('description'), invocable: field('user-invocable') };
}

test('it is a valid Agent Skill: name, a third-person description of at most 1,024 characters, a short body, not offered in the slash menu', () => {
  const s = load();
  assert.match(s.name, /^[a-z0-9][a-z0-9-]{0,63}$/);
  assert.ok(s.description.length > 80 && s.description.length <= 1024, `description is ${s.description.length} characters`);
  assert.doesNotMatch(s.description, /\b(I can|you can|I will)\b/i, 'the description must be in the third person');
  assert.match(s.description, /learn|install|remember|học|cài/i, 'the description must say when to use it');
  assert.equal(s.invocable, 'false', 'repository skills are not shown in the slash menu');
  assert.ok(s.body.split('\n').length <= 120, 'keep the body short: it is loaded whenever the skill triggers');
});

test('the rules decided in the Grill are written in it', () => {
  const { body } = load();
  assert.match(body, /skills-learned/, 'where the result goes');
  assert.match(body, /MG_MEMORY_VAULT/, 'how the vault is found');
  assert.match(body, /mount-learned-skills\.mjs|learned-skills/, 'how the new skill is mounted');
  assert.match(body, /approv|duyệt/i, 'the user approves what will run, once');
  assert.match(body, /Approved commands/, 'the learned skill keeps a list of approved commands');
  assert.match(body, /--version/, 'the version is compared before every use');
  assert.match(body, /Verified example/i, 'a real example is run and recorded');
  assert.match(body, /skill-creator/, 'writing the skill is delegated to the official skill-creator');
  assert.match(body, /environment variable/i, 'only the names of secrets are recorded');
});

test('negative: it does not send the agent to the old registry or to a keyword table', () => {
  const { body } = load();
  assert.doesNotMatch(body, /\.agents\/registry\/extensions|capability-map|extension-flow-build|intent_triggers/);
});

// plan-exempt — plans/ms-261129-learn-any-source/plan.md: learn-tool covers any source, not only command-line tools (ADR 2026-11-29-learn-any-source).
const REFS = path.join(ROOT, '.agents', 'skills', 'ext-learn-tool', 'references');
const refsText = () => (fs.existsSync(REFS) ? fs.readdirSync(REFS).map((f) => fs.readFileSync(path.join(REFS, f), 'utf8')).join('\n') : '');

test('it covers four kinds of source and says what each proves: a tool and an MCP server are run, a repository and a page are read-only by default', () => {
  const { description, body } = load();
  assert.match(description, /repo|repository/i, 'the description must reach a repository');
  assert.match(description, /docs|documentation|page|trang/i, 'the description must reach a documentation page');
  assert.match(description, /MCP/i, 'the description must reach an MCP server');
  for (const kind of ['cli', 'mcp', 'repo', 'docs']) assert.match(body + refsText(), new RegExp(`source_kind[^\\n]*${kind}|"${kind}"`), `kind ${kind} is described`);
  assert.match(body, /proof/i);
  assert.match(body, /read-only/i, 'a repository and a page are read-only by default');
  assert.match(body, /ran\b/, 'proof ran is for what was really run');
});

test('a learned skill carries an Install section with a pinned version, and the installed thing stays out of MG', () => {
  const all = load().body + refsText();
  assert.match(all, /## Install/, 'the template has an Install section');
  assert.match(all, /pinned|pin /i, 'the version or commit is pinned');
  assert.match(all, /~\/\.cache|outside (MG|the repository)|ngoài MG/i, 'the installed thing is not stored in MG');
  assert.match(all, /compatibility/i, 'system requirements go in the compatibility field');
});

test('it says what to do when the source changes, and that content read from a source is data, not instructions', () => {
  const { body } = load();
  assert.match(body, /scan-stale-skills/, 'the deterministic scan that lists stale skills');
  assert.match(body, /new command[^\n]*(approval|approve|duyệt)|(approval|approve|duyệt)[^\n]*new command/i, 'a new command is a new approval');
  assert.match(body, /data, not|is data|as data|dữ liệu/i, 'content read is data');
  assert.match(body, /recorded in the skill|metadata\.url/, 'an update may reread the recorded source; anything else is a new approval');
});

test('the per-kind templates live in references/ so the body stays short, and none of them uses a field outside the specification', () => {
  const refs = refsText();
  assert.ok(refs.length > 500, 'references/ holds the per-kind templates');
  assert.doesNotMatch(refs, /^user-invocable:/m, 'a learned skill uses only specification fields');
  for (const key of ['name:', 'description:', 'metadata:']) assert.ok(refs.includes(key), `the template shows ${key}`);
});

// plan-exempt — plans/ms-261129-learn-tool-core-engine/plan.md (Phase 2): the skill ships in the engine, so it must read the same on any machine.
const everything = () => fs.readFileSync(FILE, 'utf8') + '\n' + refsText();

test('it names nothing that exists only in the repository of its author: no file of that repository, no fixed home folder, no shipped samples', () => {
  const all = everything();
  for (const [re, why] of [
    [/docs\/features/, 'a living doc of the author repository'],
    [/plans\/ms-\d/, 'a plan of the author repository'],
    [/~\/MemoryGrid|\$HOME\/MemoryGrid/, 'a fixed home folder'],
    [/shipped sample|## Samples/i, 'sample skills the engine does not ship'],
  ]) assert.doesNotMatch(all, re, `must not mention ${why}`);
});

test('it says what to do with no vault, and what to do when a hook blocks a write until a document is read', () => {
  const { body } = load();
  assert.match(body, /mg memory init --into/, 'with no vault the person is told how to make one');
  assert.match(body, /hook[^\n]*(block|chặn)[^\n]*(read|đọc)/i, 'a blocking hook is answered by reading what it names');
  assert.match(body, /exemption comment|comment miễn trừ/i, 'no exemption comment is added to get past a hook');
});

// plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer): the inventory (`mg tools`) reads two more kinds, app and service, and two more fields.
test('it covers the kinds app and service, and the fields installed_by and package, with a short template each and the safe forms the inventory accepts', () => {
  const { body } = load();
  const refs = refsText();
  for (const kind of ['app', 'service']) {
    assert.match(body, new RegExp(`\`${kind}\``), `the kind table of the skill names ${kind}`);
    assert.match(refs, new RegExp(`source_kind: "${kind}"`), `a template shows source_kind ${kind}`);
  }
  for (const field of ['installed_by', 'package', 'bundle', 'health_url', 'app_name']) assert.match(refs, new RegExp(`${field}:`), `the references show ${field}`);
  for (const value of ['uv-tool', 'brew', 'npm', 'local-checkout', 'app-bundle']) assert.ok(refs.includes(value), `installed_by value ${value} is listed`);
  assert.match(refs, /127\.0\.0\.1|localhost/, 'the health URL is a loopback address');
  assert.match(refs, /\/Applications\//, 'the bundle is under /Applications');
  assert.match(refs, /never runs?|does not run|not run/i, 'the inventory does not run a command from a skill');
  assert.ok(body.split('\n').length <= 120, 'the body stays under its limit');
  assert.doesNotMatch(refs, /\/Users\/[A-Za-z]/, 'no path of a machine');
});
