// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, owner's request of 2026-12-02): the by-hand door to the memory tools.
// living-docs-exempt — test of scripts/mg-cli and scripts/memory-core/manual.mjs, no docs/features doc tracks it.
//
// Measured 2026-12-02 before this existed: of the 12 tools only knowledge and learned had a command; nothing listed the tools for a person.
// Runs in the private repository and in the engine: both route `mg memory ...` to the same commands/memory.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { MG_ROOT } from '../_root.mjs';

const MG = path.join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');
const FIXTURE_TOOLS = ['knowledge_create', 'knowledge_stale', 'knowledge_verify', 'memory_capabilities', 'memory_capture', 'memory_get', 'memory_kg_add', 'memory_kg_invalidate', 'memory_kg_query', 'memory_reindex', 'memory_search'];

function vault(extra = {}) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-manual-'));
  const root = path.join(dir, 'notes');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'deploy.md'), '# Deploy\n\nHow to deploy the zebra service to staging.\n');
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(dir, 'cfg'), MG_MEMORY_VAULT: root, MG_MEMORY_DATA: path.join(dir, 'data'), MG_MEMORY_EMBED_MODEL: '', ...extra };
  delete env.MG_MEMORY_VAULTS_FILE;
  Object.assign(env, extra);
  const mg = (...args) => { const r = spawnSync(process.execPath, ['--no-warnings', MG, 'memory', ...args], { env, encoding: 'utf8', timeout: 60_000 }); return { code: r.status, out: r.stdout, err: r.stderr, all: `${r.stdout}${r.stderr}` }; };
  return { root, dir, mg, clean: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('tools lists all eleven with what writes, one tool in full, and the same list as JSON; an unknown name says which exist', () => {
  const v = vault();
  try {
    const list = v.mg('tools');
    assert.equal(list.code, 0, list.all);
    for (const name of FIXTURE_TOOLS) assert.match(list.out, new RegExp(`^  ${name}\\s+(read |write)\\s+\\S`, 'm'), name);
    assert.match(list.out, /^  memory_search\s+read\s/m);
    assert.match(list.out, /^  memory_capture\s+write\s/m);
    assert.match(list.out, /^  knowledge_stale\s+read\s/m);
    assert.doesNotMatch(list.out, /learned_add/, "a lesson is a kind of memory_capture, not a tool");
    const json = JSON.parse(v.mg('tools', '--json').out);
    assert.deepEqual(json.map((t) => t.name).sort(), FIXTURE_TOOLS);
    assert.equal(json.find((t) => t.name === 'memory_search').parameters.required[0], 'query');
    assert.equal(json.find((t) => t.name === 'memory_search').always_loaded, true);
    const one = v.mg('tools', 'memory_capture');
    assert.match(one.out, /^memory_capture {2}\(write\)/);
    assert.match(one.out, /text \(required\): string/);
    const unknown = v.mg('tools', 'nope');
    assert.equal(unknown.code, 1);
    assert.match(unknown.err, /no tool named "nope" \(memory_search, /);
  } finally { v.clean(); }
});

test('search and get give a person what the tools give an agent: the same paths, match and coverage, the same JSON with --json', () => {
  const v = vault();
  try {
    const found = v.mg('search', 'zebra', 'deploy');
    assert.equal(found.code, 0, found.all);
    assert.match(found.out, /^deploy\.md {2}\[words 1\] {2}# Deploy How to deploy the zebra service/m);
    const json = JSON.parse(v.mg('search', 'zebra deploy', '--json').out);
    assert.deepEqual(json.map((r) => [r.path, r.match, r.coverage]), [['deploy.md', 'words', 1]]);
    assert.equal(v.mg('search', 'unrelated pangolin').out.trim(), 'no note found');
    assert.equal(v.mg('search', 'zebra', '--path-prefix=elsewhere').out.trim(), 'no note found', 'the folder filter applies');
    const note = v.mg('get', 'deploy.md');
    assert.equal(note.code, 0);
    assert.match(note.out, /How to deploy the zebra service to staging\./);
    const missing = v.mg('get', 'nope.md');
    assert.equal(missing.code, 1);
    assert.match(missing.err, /not found: nope\.md/);
    fs.writeFileSync(path.join(v.root, 'long.md'), `# Long\n\n${'word '.repeat(400)}\n`);
    const piece = v.mg('get', 'long.md', '--max-chars=100');
    assert.match(piece.out, /\(shown 0-100 of \d+ characters; the rest: --offset=100\)/);
    assert.equal(v.mg('get', 'long.md', '--max-chars=100', '--offset=100', '--json').code, 0);
  } finally { v.clean(); }
});

test('capture saves a note that the next search finds, says when the same text is already there, and the file is where it said', () => {
  const v = vault();
  try {
    const a = v.mg('capture', 'The staging credentials rotate every ninety days.', '--title=Rotation', '--source=cli');
    assert.equal(a.code, 0, a.all);
    const rel = /^saved: (\S+)/m.exec(a.out)[1];
    assert.match(rel, /^captures\/.*rotation.*\.md$/);
    assert.match(fs.readFileSync(path.join(v.root, rel), 'utf8'), /staging credentials rotate every ninety days/);
    const again = v.mg('capture', 'The staging credentials rotate every ninety days.');
    assert.match(again.out, /^already saved: /m);
    assert.equal(fs.readdirSync(path.join(v.root, 'captures')).length, 1, 'no second file');
    assert.match(v.mg('search', 'credentials ninety days').out, new RegExp(rel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  } finally { v.clean(); }
});

test('facts: add, query, end, query again; a bad date is refused with the reason and exit 1', () => {
  const v = vault();
  try {
    assert.match(v.mg('kg', 'add', 'Alice', 'works at', 'Acme', '--from=2026-01-01').out, /^recorded: kg\//m);
    const q = v.mg('kg', 'query', 'Alice');
    assert.match(q.out, /Alice works at Acme {2}\(2026-01-01 to now\) {2}\[current\]/);
    assert.match(v.mg('kg', 'invalidate', 'Alice', 'works at', 'Acme', '--ended=2026-06-30').out, /ended: 1 fact/);
    const after = v.mg('kg', 'query', 'Alice');
    assert.match(after.out, /\(2026-01-01 to 2026-06-30\)/);
    assert.doesNotMatch(after.out, /\[current\]/);
    assert.match(v.mg('kg', 'query', 'Alice', '--as-of=2026-03-01').out, /Alice works at Acme/);
    const bad = v.mg('kg', 'add', 'Bob', 'is', 'late', '--from=2026-13-45');
    assert.equal(bad.code, 1);
    assert.match(bad.err, /YYYY-MM-DD/);
    assert.equal(v.mg('kg', 'frobnicate').code, 1);
    assert.match(v.mg('kg').all, /usage: mg memory kg add\|query\|list\|invalidate/);
  } finally { v.clean(); }
});

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 7, threshold T11): the desktop app shows the facts of the person's vault, and needs a way to list them all.
test('kg list: every fact, the ended ones too, in the same order each time; an empty vault says so; it is a by-hand command, not a twelfth tool', () => {
  const v = vault();
  try {
    assert.match(v.mg('kg', 'list').out, /no facts recorded/);
    assert.deepEqual(JSON.parse(v.mg('kg', 'list', '--json').out), { facts: [], count: 0 });
    assert.equal(v.mg('kg', 'add', 'Alpha', 'uses', 'PostgreSQL', '--from=2026-11-01').code, 0);
    assert.equal(v.mg('kg', 'add', 'Alpha', 'hosted on', 'Fly', '--from=2026-10-01').code, 0);
    assert.equal(v.mg('kg', 'add', 'Lan', 'leads', 'infra').code, 0);
    assert.equal(v.mg('kg', 'invalidate', 'Alpha', 'hosted on', 'Fly', '--ended=2026-11-20').code, 0);
    const list = JSON.parse(v.mg('kg', 'list', '--json').out);
    assert.equal(list.count, 3);
    assert.deepEqual(list.facts.map((f) => [f.subject, f.predicate, f.object, f.valid_from, f.valid_to, f.current]), [
      ['Alpha', 'hosted on', 'Fly', '2026-10-01', '2026-11-20', false],
      ['Alpha', 'uses', 'PostgreSQL', '2026-11-01', null, true],
      ['Lan', 'leads', 'infra', null, null, true],
    ]);
    assert.ok(list.facts.every((f) => /^[0-9a-f]{12}$/.test(f.id)), 'each fact has a stable id');
    const text = v.mg('kg', 'list').out;
    assert.match(text, /^Alpha hosted on Fly {2}\(2026-10-01 to 2026-11-20\)$/m);
    assert.match(text, /^Alpha uses PostgreSQL {2}\(2026-11-01 to now\) {2}\[current\]$/m);
    assert.match(text, /^3 fact\(s\)$/m);
    assert.deepEqual(JSON.parse(v.mg('tools', '--json').out).map((t) => t.name).sort(), FIXTURE_TOOLS, 'the tools are still the eleven of contract v1');
  } finally { v.clean(); }
});

test('a vault that is read only refuses a write with the reason and writes nothing; the missing arguments get the usage line', () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-manual-ro-'));
  try {
    const root = path.join(dir, 'ref');
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(root, 'a.md'), '# A\n\nreference text\n');
    const file = path.join(dir, 'vaults.yaml');
    fs.writeFileSync(file, `vaults:\n  - name: ref\n    path: ${root}\n    mode: read\n`);
    const env = { ...process.env, MG_MEMORY_VAULTS_FILE: file, MG_MEMORY_DATA: path.join(dir, 'data'), MG_MEMORY_EMBED_MODEL: '' };
    const run = (...args) => { const r = spawnSync(process.execPath, ['--no-warnings', MG, 'memory', ...args], { env, encoding: 'utf8', timeout: 60_000 }); return { code: r.status, all: `${r.stdout}${r.stderr}`, out: r.stdout }; };
    const w = run('capture', 'some text that should not be saved anywhere');
    assert.equal(w.code, 1);
    assert.match(w.all, /no writable vault/);
    assert.deepEqual(fs.readdirSync(root), ['a.md']);
    assert.match(run('search', 'reference').out, /^ref\/a\.md/m, 'searching a read-only vault works');
    const noArgs = run('search');
    assert.equal(noArgs.code, 1);
    assert.match(noArgs.all, /usage: mg memory search <words\.\.\.>/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
