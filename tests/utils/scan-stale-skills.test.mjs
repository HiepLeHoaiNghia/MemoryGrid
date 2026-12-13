// plan-exempt — plans/ms-261129-learn-any-source/plan.md (approved: APPROVE: build ms-261129-learn-any-source). living-docs-exempt — test of scripts/agent-config/scan-stale-skills.mjs.
//
// The script reads the skills an agent learned (`<vault>/skills-learned/<name>/SKILL.md`) and says which are stale: the version, commit or page hash pinned in the
// skill differs from the real one. It uses no LLM and runs only three fixed kinds of probe (`<binary> --version`, `git ls-remote <url> HEAD`, a hash of a page).
// The real value is read through an injected `probe`, so these tests run no tool and use no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseSkill, specProblems, contentProblems, conventionProblems, staleness, scanDir } from '../../scripts/agent-config/scan-stale-skills.mjs';

const skill = (front, body = '# x\n') => `---\n${front}\n---\n${body}`;
const GOOD = (extra = '') => skill(`name: jq\ndescription: Filters and reshapes JSON with jq. Use when the user mentions jq or wants one field out of a JSON file.\nmetadata:\n  source_kind: "cli"\n  binary: "jq"\n  pinned: "1.7.1"\n  verified: "2026-11-29"\n  proof: "ran"${extra}`);

test('parseSkill reads name, description, compatibility and the metadata map', () => {
  const s = parseSkill(GOOD());
  assert.equal(s.name, 'jq');
  assert.match(s.description, /^Filters and reshapes JSON/);
  assert.equal(s.metadata.source_kind, 'cli');
  assert.equal(s.metadata.pinned, '1.7.1');
});

test('specProblems follows the Agent Skills specification: name, description length, allowed fields', () => {
  assert.deepEqual(specProblems('jq', parseSkill(GOOD())), []);
  assert.match(specProblems('other', parseSkill(GOOD())).join('\n'), /name .* must equal the folder name/i);
  assert.match(specProblems('JQ', parseSkill(skill('name: JQ\ndescription: A valid length description of the tool, long enough to count.'))).join('\n'), /lowercase/i);
  assert.match(specProblems('x', parseSkill(skill(`name: x\ndescription: ${'a'.repeat(1025)}`))).join('\n'), /description .* 1,?024/i);
  assert.match(specProblems('x', parseSkill(skill('name: x\ndescription: ok ok ok\nuser-invocable: false'))).join('\n'), /unexpected field.*user-invocable/i);
  assert.match(specProblems('x', parseSkill(skill('name: x'))).join('\n'), /description/i);
});

test('contentProblems refuses a secret and the path of a person machine, because the skill goes into git', () => {
  assert.deepEqual(contentProblems(GOOD()), []);
  const fake = `ghp_${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}`;
  assert.match(contentProblems(GOOD(`\n---\nuse ${fake}`)).join('\n'), /secret|github/i);
  assert.match(contentProblems(skill('name: x\ndescription: d d d d d d d d d d d d d d d d d d d d', 'run /Users/someone/bin/tool\n')).join('\n'), /machine path/i);
});

test('staleness: fresh when the real value equals the pinned one, stale when it differs, and a version is compared as a number, not as text', async () => {
  const probe = async (kind, s) => ({ cli: 'jq-1.7.1', repo: 'abc123', docs: 'hash-1' })[kind];
  assert.equal((await staleness(parseSkill(GOOD()), probe)).status, 'fresh');
  assert.equal((await staleness(parseSkill(GOOD()), async () => 'jq-1.8.0')).status, 'stale');
  const repo = parseSkill(skill('name: r\ndescription: Repository skill. Use when the user names this repository.\nmetadata:\n  source_kind: "repo"\n  url: "https://github.com/jqlang/jq"\n  pinned: "abc123"'));
  assert.equal((await staleness(repo, probe)).status, 'fresh');
  assert.equal((await staleness(repo, async () => 'def456')).status, 'stale');
});

test('staleness: an unpinned skill, an unsupported kind and an unsafe value are said, not guessed', async () => {
  const probe = async () => 'x';
  assert.equal((await staleness(parseSkill(skill('name: u\ndescription: Missing pin. Use when testing the scan.\nmetadata:\n  source_kind: "cli"\n  binary: "jq"')), probe)).status, 'unpinned');
  assert.equal((await staleness(parseSkill(skill('name: m\ndescription: An MCP server. Use when testing the scan.\nmetadata:\n  source_kind: "mcp"\n  pinned: "h"')), probe)).status, 'manual');
  const bad = (binary) => parseSkill(skill(`name: b\ndescription: Unsafe binary name. Use when testing the scan.\nmetadata:\n  source_kind: "cli"\n  binary: "${binary}"\n  pinned: "1"`));
  for (const b of ['jq; rm -rf /', '../jq', '/bin/jq', 'jq $(id)', '-x']) assert.equal((await staleness(bad(b), probe)).status, 'refused', `${b} must be refused`);
  const url = (u) => parseSkill(skill(`name: d\ndescription: Unsafe url. Use when testing the scan.\nmetadata:\n  source_kind: "docs"\n  url: "${u}"\n  pinned: "h"`));
  for (const u of ['file:///etc/passwd', 'https://x.test/a b', 'https://x.test/;ls', '--upload-pack=x']) assert.equal((await staleness(url(u), probe)).status, 'refused', `${u} must be refused`);
});

test('scanDir lists every skill with its status and reports a folder that is not a skill', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-stale-'));
  try {
    fs.mkdirSync(path.join(dir, 'jq'));
    fs.writeFileSync(path.join(dir, 'jq', 'SKILL.md'), GOOD());
    fs.mkdirSync(path.join(dir, 'empty'));
    const out = await scanDir(dir, { probe: async () => 'jq-1.8.0' });
    assert.deepEqual(out.map((r) => [r.name, r.status]).sort(), [['empty', 'invalid'], ['jq', 'stale']]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// plan-exempt — plans/ms-261129-learn-any-source/plan.md (Phase 5): a page or repository is read, not run, so a documentation skill must never claim `ran`.
test('conventionProblems: proof is ran or read-only, and a docs skill can never claim ran', async () => {
  const docs = (proof) => parseSkill(skill(`name: d\ndescription: Notes on a page. Use when the user asks about this page.\nmetadata:\n  source_kind: "docs"\n  url: "https://x.test/a"\n  pinned: "h"${proof === undefined ? '' : `\n  proof: "${proof}"`}`));
  assert.deepEqual(conventionProblems(docs('read-only')), []);
  assert.match(conventionProblems(docs('ran')).join('\n'), /docs.*proof.*ran|proof.*ran.*docs/i);
  assert.match(conventionProblems(docs('verified')).join('\n'), /proof must be/i);
  assert.match(conventionProblems(docs(undefined)).join('\n'), /proof is required/i);
  assert.deepEqual(conventionProblems(parseSkill(GOOD())), [], 'a command-line tool that was really run may say ran');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-stale-'));
  try {
    fs.mkdirSync(path.join(dir, 'd'));
    fs.writeFileSync(path.join(dir, 'd', 'SKILL.md'), skill('name: d\ndescription: Notes on a page. Use when the user asks about this page.\nmetadata:\n  source_kind: "docs"\n  url: "https://x.test/a"\n  pinned: "h"\n  proof: "ran"'));
    const out = await scanDir(dir, { probe: async () => 'h' });
    assert.equal(out[0].status, 'invalid', 'a docs skill claiming ran is rejected, even when its pinned value is fresh');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer): an app or a service is not probed by this script (`mg tools` probes it), so it is `manual` like an MCP server, with no pin.
test('an app and a service with no pin are manual, and the script exits 0 for them', async () => {
  const kind = (k, extra) => parseSkill(skill(`name: ${k}-x\ndescription: An ${k}. Use when testing the scan.\nmetadata:\n  source_kind: "${k}"\n  proof: "read-only"${extra}`));
  const never = async () => { throw new Error('the scan must not probe an app or a service'); };
  for (const k of ['app', 'service']) {
    const r = await staleness(kind(k, '\n  health_url: "http://127.0.0.1:3000/health"'), never);
    assert.equal(r.status, 'manual', k);
    assert.match(r.detail, /mg tools/);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-stale-'));
  try {
    const skills = path.join(dir, 'skills-learned', 'app-x');
    fs.mkdirSync(skills, { recursive: true });
    fs.writeFileSync(path.join(skills, 'SKILL.md'), skill('name: app-x\ndescription: An app. Use when testing the scan.\nmetadata:\n  source_kind: "app"\n  bundle: "/Applications/X.app"\n  proof: "read-only"'));
    assert.deepEqual((await scanDir(path.join(dir, 'skills-learned'), { probe: never })).map((r) => [r.name, r.status]), [['app-x', 'manual']]);
    const run = spawnSync(process.execPath, [fileURLToPath(new URL('../../scripts/agent-config/scan-stale-skills.mjs', import.meta.url)), `--vault=${dir}`], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /manual\s+app-x/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
