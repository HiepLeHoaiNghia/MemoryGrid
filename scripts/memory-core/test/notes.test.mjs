// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C6 and D2): knowledge notes and lessons, the one core behind the MCP tools and the `mg` commands.
// living-docs-exempt — test of scripts/memory-core/notes.mjs, no docs/features doc tracks it.
//
// Before: `mg knowledge` needed a 628-line schema of the owner's private repository and wrote a Vietnamese template; `mg learned add` judged the condition with a
// Vietnamese phrase list; neither was reachable by an agent except through a shell.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createNotes, conditionProblem, leadSummary, readFrontmatter, NOTE_TYPES } from '../notes.mjs';
import { createBackend } from '../tier0/index.mjs';
import { callTool, toolsFor } from '../mcp-server.mjs';

const FAKE_KEY = ['AKIA', 'IOSFODNN7EXAMPLE'].join(''); // joined at run time: the write gate would refuse this file if the key stood in it whole
const tmpVault = () => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-notes-'));
  return { root: dir, clean: () => fs.rmSync(dir, { recursive: true, force: true }) };
};
const fixed = (iso) => () => new Date(`${iso}T12:00:00Z`);
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const GOOD = { category: 'tools', slug: 'zebra-deploy', summary: 'How the zebra service is deployed to staging, and why the order matters.', body: 'Run the migration first, then the service.' };
const ageOf = (day) => Math.floor((Date.parse('2026-12-02T12:00:00Z') - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);

// ---- knowledge_create -----------------------------------------------------------------------------------------------------

test('a note made with a summary and a body has the frontmatter, the headings and passes the check; the file is where the result says', () => {
  const v = tmpVault();
  try {
    const n = createNotes({ root: v.root, now: fixed('2026-12-02') });
    const r = n.knowledgeCreate(GOOD);
    assert.equal(r.path, 'knowledge/tools/zebra-deploy.md');
    const md = read(v.root, r.path);
    assert.deepEqual(readFrontmatter(md), { id: 'zebra-deploy', type: 'knowledge', status: 'active', last_updated: '2026-12-02', tags: ['zebra-deploy'], source: '' });
    for (const h of ['# zebra-deploy', '## Triggers & Symptoms', '## Core', '## How to apply', '## Sources']) assert.ok(md.includes(h), h);
    assert.match(md, /Run the migration first/);
    assert.deepEqual(n.knowledgeVerify({ path: r.path }), { decision: 'PASS', path: r.path, missing: [] });
  } finally { v.clean(); }
});

test('without a summary the lead is a comment, so the note fails the check until somebody writes it: an empty shell does not pass', () => {
  const v = tmpVault();
  try {
    const n = createNotes({ root: v.root });
    const r = n.knowledgeCreate({ category: 'tools', slug: 'empty-shell' });
    assert.match(r.next, /write the lead summary/);
    const check = n.knowledgeVerify({ path: r.path });
    assert.equal(check.decision, 'FAIL');
    assert.deepEqual(check.missing.map((m) => m.split(':')[0]), ['lead summary']);
  } finally { v.clean(); }
});

test('a note in Vietnamese passes: nothing in the check depends on the language', () => {
  const v = tmpVault();
  try {
    const n = createNotes({ root: v.root });
    const r = n.knowledgeCreate({ category: 'ví-điện-tử', slug: 'hạn-mức', title: 'Hạn mức nạp ví', summary: 'Hạn mức nạp tối đa mỗi ngày và lý do đặt ra.', body: 'Năm triệu đồng mỗi ngày.' });
    assert.equal(r.path, 'knowledge/ví-điện-tử/hạn-mức.md');
    assert.equal(n.knowledgeVerify({ path: r.path }).decision, 'PASS');
    assert.match(read(v.root, r.path), /^# Hạn mức nạp ví$/m);
  } finally { v.clean(); }
});

test('create never overwrites, and refuses names that could leave the folder, a bad type, or a secret; nothing is written in each case', () => {
  const v = tmpVault();
  try {
    const n = createNotes({ root: v.root });
    n.knowledgeCreate(GOOD);
    assert.throws(() => n.knowledgeCreate({ ...GOOD, summary: 'a second try' }), /already exists/);
    assert.match(read(v.root, 'knowledge/tools/zebra-deploy.md'), /How the zebra service/, 'the first note is untouched');
    for (const bad of [{ slug: '../x' }, { slug: 'a/b' }, { slug: '' }, { slug: 'a b' }, { slug: '.hidden' }, { category: '../../etc' }, { category: 'tools/../..' }, { category: '' }, { category: '/abs' }]) {
      assert.throws(() => n.knowledgeCreate({ ...GOOD, slug: 'ok', ...bad }), /not allowed/, JSON.stringify(bad));
    }
    assert.throws(() => n.knowledgeCreate({ ...GOOD, slug: 'ok', type: 'problem' }), /not one of/);
    assert.throws(() => n.knowledgeCreate({ ...GOOD, slug: 'leaky', summary: `the key is ${FAKE_KEY} and the secret follows` }), /write refused \(secret-detected\)/);
    assert.deepEqual(fs.readdirSync(path.join(v.root, 'knowledge'), { recursive: true }).filter((f) => f.endsWith('.md')).sort(), ['tools/zebra-deploy.md']);
    assert.ok(!fs.readdirSync(v.root).some((f) => !['knowledge', 'logs'].includes(f)), 'only knowledge/ and the gate\'s audit log exist: nothing escaped');
  } finally { v.clean(); }
});

// ---- knowledge_verify -----------------------------------------------------------------------------------------------------

test('verify names what is wrong: no frontmatter, broken YAML, a missing key, an unknown type, a bad date, an empty lead', () => {
  const v = tmpVault();
  try {
    const n = createNotes({ root: v.root });
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(v.root, rel)), { recursive: true }); fs.writeFileSync(path.join(v.root, rel), text); return rel; };
    const keys = (rel) => n.knowledgeVerify({ path: rel }).missing.map((m) => m.split(':')[0]);
    assert.deepEqual(keys(put('knowledge/a.md', '# T\n\nlead\n')), ['frontmatter']);
    assert.deepEqual(keys(put('knowledge/b.md', '---\nid: [unclosed\n---\n# T\n\nlead\n')), ['frontmatter']);
    assert.deepEqual(keys(put('knowledge/c.md', '---\nid: c\ntype: knowledge\nstatus: active\nlast_updated: 2026-12-02\n---\n# T\n\nlead\n')), ['frontmatter.tags']);
    assert.deepEqual(keys(put('knowledge/d.md', '---\nid: d\ntype: diary\nstatus: active\nlast_updated: 2026-12-02\ntags: [d]\n---\n# T\n\nlead\n')), ['frontmatter.type']);
    assert.deepEqual(keys(put('knowledge/e.md', '---\nid: e\ntype: other\nstatus: active\nlast_updated: 2026-13-45\ntags: [e]\n---\n# T\n\nlead\n')), ['frontmatter.last_updated']);
    assert.deepEqual(keys(put('knowledge/f.md', '---\nid: f\ntype: other\nstatus: active\nlast_updated: 2026-12-02\ntags: [f]\n---\n# T\n\n<!-- only a comment -->\n\n## Core\n')), ['lead summary']);
    assert.equal(n.knowledgeVerify({ path: put('knowledge/ok.md', '---\nid: ok\ntype: other\nstatus: active\nlast_updated: 2026-12-02\ntags: [ok]\n---\n# T\n\nA real lead.\n\n## Core\n') }).decision, 'PASS');
  } finally { v.clean(); }
});

test('verify reads only a .md note inside the vault, and says so when there is none', () => {
  const v = tmpVault();
  const outside = tmpVault();
  try {
    fs.writeFileSync(path.join(outside.root, 'secret.md'), '---\nid: x\n---\n');
    fs.mkdirSync(path.join(v.root, 'knowledge'));
    fs.symlinkSync(outside.root, path.join(v.root, 'knowledge', 'link'));
    const n = createNotes({ root: v.root });
    for (const p of ['../x.md', '/etc/passwd', 'knowledge/a.txt', 'knowledge/link/secret.md', '', 42]) assert.throws(() => n.knowledgeVerify({ path: p }), /path must|inside the vault/, JSON.stringify(p));
    assert.throws(() => n.knowledgeVerify({ path: 'knowledge/missing.md' }), /note not found/);
    assert.equal(fs.readdirSync(path.join(v.root, 'knowledge')).join(), 'link', 'verify writes nothing, not even a report file');
  } finally { v.clean(); outside.clean(); }
});

// ---- knowledge_stale ------------------------------------------------------------------------------------------------------

test('stale lists the notes older than the limit, oldest first, and counts the ones with no usable date instead of guessing', () => {
  const v = tmpVault();
  const empty = tmpVault();
  try {
    const put = (rel, date) => { fs.mkdirSync(path.dirname(path.join(v.root, rel)), { recursive: true }); fs.writeFileSync(path.join(v.root, rel), `---\nid: x\ntype: other\nstatus: active\n${date === undefined ? '' : `last_updated: ${date}\n`}tags: [x]\n---\n# T\n\nlead\n`); };
    put('knowledge/old.md', '2025-01-01');
    put('knowledge/older/deep.md', '2024-06-01');
    put('knowledge/fresh.md', '2026-11-30');
    put('knowledge/nodate.md');
    put('knowledge/baddate.md', 'last week');
    fs.writeFileSync(path.join(v.root, 'knowledge', 'plain.md'), 'no frontmatter at all\n');
    fs.writeFileSync(path.join(v.root, 'knowledge', 'ignored.txt'), 'not a note');
    const n = createNotes({ root: v.root, now: fixed('2026-12-02') });
    const r = n.knowledgeStale({});
    assert.deepEqual(r.stale.map((s) => [s.path, s.age_days]), [['knowledge/older/deep.md', ageOf('2024-06-01')], ['knowledge/old.md', ageOf('2025-01-01')]]);
    assert.equal(r.checked, 6);
    assert.equal(r.missing_or_invalid_last_updated, 3);
    assert.equal(n.knowledgeStale({ days: 10000 }).count, 0);
    assert.equal(n.knowledgeStale({ days: 0 }).count, 3, 'the note of 2 days ago counts at 0 days');
    assert.throws(() => n.knowledgeStale({ days: -1 }), /0 or more/);
    assert.equal(createNotes({ root: empty.root }).knowledgeStale({}).checked, 0, 'a vault with no knowledge/ folder is empty, not an error');
  } finally { v.clean(); empty.clean(); }
});

// ---- learned_add ----------------------------------------------------------------------------------------------------------

test('the condition check counts characters and words and refuses placeholders, in any language', () => {
  const ok = ['the build fails with "schema not found" after the monorepo move', 'khi triển khai Docker cho frontend thiếu tệp schema', '部署 前端 容器 时 缺少 schema 文件 报错 找不到', 'when the deploy fails on staging only'];
  for (const c of ok) assert.equal(conditionProblem(c), null, c);
  const bad = [['', /0 characters/], ['khi cần', /7 characters/], ['too short', /characters/], ['aaaaaaaaaaaaaaaaaaaaaa', /1 word/], ['TODO fill this in later', /placeholder/], ['n/a at this time really', /placeholder/], ['...', /characters/], ['same same same same same', /repeats one word/]];
  for (const [c, re] of bad) assert.match(conditionProblem(c) ?? '', re, c);
  assert.equal(conditionProblem('two words only here'), null, 'four words of 19 characters is accepted: no language-free rule can call it vague');
});

test('a lesson goes in as the newest line, creates the file on the first add, escapes |, refuses a newline, and a refusal writes nothing', () => {
  const v = tmpVault();
  try {
    const n = createNotes({ root: v.root, now: fixed('2026-12-02') });
    const lesson = { domain: 'deploy', text: 'run the migration | then the service', condition: 'the deploy fails on staging with a missing column', source: 'incident 12', verify: 'run the deploy on staging' };
    const a = n.learnedAdd(lesson);
    assert.equal(a.path, 'learning/learned.md');
    assert.match(read(v.root, a.path), /^# Lessons learned\n/);
    n.learnedAdd({ ...lesson, domain: 'sql', text: 'second' });
    const lines = read(v.root, a.path).split('\n').filter((l) => l.startsWith('- '));
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^- 2026-12-02 \| sql \| second \|/, 'newest first');
    assert.match(lines[1], /run the migration \\\| then the service/, 'the pipe is escaped, so the line still has six cells');
    assert.equal(lines[1].split(/(?<!\\)\|/).length, 6);
    const before = read(v.root, a.path);
    assert.throws(() => n.learnedAdd({ ...lesson, text: 'two\nlines' }), /single line/);
    assert.throws(() => n.learnedAdd({ ...lesson, condition: 'khi cần' }), /7 characters/);
    assert.throws(() => n.learnedAdd({ ...lesson, source: '' }), /source must be/);
    assert.throws(() => n.learnedAdd({ ...lesson, text: `token ${FAKE_KEY} leaked` }), /secret-detected/);
    assert.equal(read(v.root, a.path), before, 'every refusal left the file as it was');
  } finally { v.clean(); }
});

test('an old line that holds a secret does not stop the next lesson: only the new line is scanned', () => {
  const v = tmpVault();
  try {
    fs.mkdirSync(path.join(v.root, 'learning'));
    fs.writeFileSync(path.join(v.root, 'learning', 'learned.md'), `# Lessons learned\n\n- 2026-01-01 | x | old ${FAKE_KEY} | Condition: when it was written then | Source: s | Verify: v\n`);
    const n = createNotes({ root: v.root });
    n.learnedAdd({ domain: 'a', text: 'fine', condition: 'whenever the staging deploy fails', source: 's', verify: 'v' });
    assert.equal(read(v.root, 'learning/learned.md').split('\n').filter((l) => l.startsWith('- ')).length, 2);
  } finally { v.clean(); }
});

test('three processes adding lessons at once keep every line (without the lock the write-backs overwrite each other and the count falls short)', async () => {
  const v = tmpVault();
  try {
    const here = fileURLToPath(new URL('../notes.mjs', import.meta.url));
    const script = `import { createNotes } from ${JSON.stringify(here)}; const n = createNotes({ root: ${JSON.stringify(v.root)} }); for (let i = 0; i < 8; i++) n.learnedAdd({ domain: 'p' + process.argv[1], text: 'lesson ' + i, condition: 'when process ' + process.argv[1] + ' adds line ' + i, source: 's', verify: 'v' });`;
    const run = (id) => new Promise((resolve, reject) => { const c = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', script, id], { stdio: ['ignore', 'ignore', 'inherit'] }); c.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`child ${id} exited ${code}`)))); });
    await Promise.all(['1', '2', '3'].map(run));
    assert.equal(read(v.root, 'learning/learned.md').split('\n').filter((l) => l.startsWith('- ')).length, 24);
  } finally { v.clean(); }
});

// ---- the MCP tools --------------------------------------------------------------------------------------------------------

const withBackend = async (fn, { mounts } = {}) => {
  const v = tmpVault();
  const data = path.join(path.dirname(v.root), `${path.basename(v.root)}-data`);
  const backend = createBackend(mounts ? { mounts: mounts(v.root), dataDir: data } : { vaultRoot: v.root, dataDir: data });
  try { return await fn(backend, v.root); } finally { await backend.close(); v.clean(); fs.rmSync(data, { recursive: true, force: true }); }
};
const out = (r) => JSON.parse(r.content[0].text);

test('the knowledge tools exist when the backend can write, and a note and a lesson made through the tools are found by the next search; the note passes its check', async () => {
  await withBackend(async (backend) => {
    const names = toolsFor(backend).map((t) => t.name);
    for (const t of ['knowledge_create', 'knowledge_verify', 'knowledge_stale']) assert.ok(names.includes(t), t);
    assert.ok(!names.includes('learned_add'), 'a lesson is a kind of memory_capture, not a tool of its own');
    assert.deepEqual(toolsFor(backend).find((t) => t.name === 'memory_capture').inputSchema.properties.kind.enum, ['note', 'decision', 'fact', 'lesson']);
    const created = out(await callTool(backend, 'knowledge_create', GOOD));
    assert.equal(created.path, 'knowledge/tools/zebra-deploy.md');
    const hit = out(await callTool(backend, 'memory_search', { query: 'zebra staging migration' }));
    assert.equal(hit[0].path, 'knowledge/tools/zebra-deploy.md', 'searchable at once');
    assert.equal(out(await callTool(backend, 'knowledge_verify', { path: created.path })).decision, 'PASS');
    assert.deepEqual(Object.values(out(await callTool(backend, 'knowledge_stale', { days: 0 }))).slice(1, 3), [1, []], 'one note checked, and one made today is not older than 0 days');
    const lesson = out(await callTool(backend, 'memory_capture', { kind: 'lesson', domain: 'deploy', text: 'migrate first', condition: 'the staging deploy fails with a missing column', source: 'chat', verify: 'redeploy' }));
    assert.equal(lesson.kind, 'lesson');
    assert.equal(lesson.saved, true);
    assert.equal(lesson.path, 'learning/learned.md');
    assert.ok(out(await callTool(backend, 'memory_search', { query: 'migrate first staging deploy missing column' })).some((r) => r.path === 'learning/learned.md'));
  });
});

test('a failed call is an error result that says why, not a crashed server', async () => {
  await withBackend(async (backend) => {
    const r = await callTool(backend, 'knowledge_create', { category: '../x', slug: 'y' });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /not allowed/);
    const l = await callTool(backend, 'memory_capture', { kind: 'lesson', domain: 'd', text: 't', condition: 'khi cần', source: 's', verify: 'v' });
    assert.match(l.content[0].text, /7 characters/);
  });
});

test('text that a read just returned is held until the person confirms it, for a note and for a lesson as for a capture', async () => {
  await withBackend(async (backend, root) => {
    const body = 'Rotate the staging credentials every ninety days and record the date in the vault so the next person knows when it happened.';
    fs.mkdirSync(path.join(root, 'ops'));
    fs.writeFileSync(path.join(root, 'ops', 'rotate.md'), `# Rotate\n\n${body}\n`);
    await backend.reindex({ full: true });
    await callTool(backend, 'memory_get', { path: 'ops/rotate.md' });
    const held = await callTool(backend, 'knowledge_create', { category: 'ops', slug: 'rotate-copy', summary: body });
    assert.equal(held.isError, true);
    assert.match(held.content[0].text, /confirmed: true/);
    assert.ok(!fs.existsSync(path.join(root, 'knowledge')), 'nothing was written while it was held');
    assert.equal((await callTool(backend, 'knowledge_create', { category: 'ops', slug: 'rotate-copy', summary: body, confirmed: true })).isError, undefined);
    const lesson = { kind: 'lesson', domain: 'ops', text: body, condition: 'the staging credentials expire without warning', source: 'ops/rotate.md', verify: 'check the date' };
    assert.equal((await callTool(backend, 'memory_capture', lesson)).isError, true);
    assert.equal((await callTool(backend, 'memory_capture', { ...lesson, confirmed: true })).isError, undefined);
  });
});

test('with several vaults the notes go to the writable one, the result carries its name, and verify accepts that path', async () => {
  const other = tmpVault();
  try {
    await withBackend(async (backend, root) => {
      const created = out(await callTool(backend, 'knowledge_create', GOOD));
      assert.equal(created.path, 'work/knowledge/tools/zebra-deploy.md');
      assert.ok(fs.existsSync(path.join(root, 'knowledge/tools/zebra-deploy.md')));
      assert.equal(out(await callTool(backend, 'knowledge_verify', { path: created.path })).decision, 'PASS');
      assert.deepEqual(fs.readdirSync(other.root), [], 'the read-only vault was not touched');
    }, { mounts: (root) => [{ name: 'work', root, writable: true }, { name: 'ref', root: other.root, writable: false }] });
  } finally { other.clean(); }
});

test('with no writable vault the tools say so instead of writing anywhere', async () => {
  const only = tmpVault();
  try {
    await withBackend(async (backend) => {
      for (const [name, args] of [['knowledge_create', GOOD], ['memory_capture', { kind: 'lesson', domain: 'd', text: 't', condition: 'when the staging deploy fails', source: 's', verify: 'v' }], ['knowledge_stale', {}]]) {
        const r = await callTool(backend, name, args);
        assert.equal(r.isError, true, name);
        assert.match(r.content[0].text, /no writable vault/, name);
      }
    }, { mounts: () => [{ name: 'ref', root: only.root, writable: false }] });
    assert.deepEqual(fs.readdirSync(only.root), []);
  } finally { only.clean(); }
});

test('the helpers behave on odd input', () => {
  assert.equal(readFrontmatter('no block'), null);
  assert.match(readFrontmatter('---\n- a\n- b\n---\n').error, /set of keys/);
  assert.equal(leadSummary('---\nid: x\n---\n# T\n\n<!-- c -->\n\n## A\ntext'), '');
  assert.equal(leadSummary('# T\nlead one\nlead two\n## A'), 'lead one\nlead two');
  assert.deepEqual(NOTE_TYPES, ['knowledge', 'convention', 'workflow', 'reference', 'other']);
});

// plan-exempt — plans/261217-codeql-triage/plan.md (Phase 1, T2): a comment nested in a comment is taken out whole.
test('T2: leadSummary leaves no comment opener behind, even when one comment is nested in another', () => {
  assert.equal(leadSummary('# T\n\n<!<!-- a -->-- b -->text\n\n## A'), 'text');
  assert.equal(leadSummary('# T\n\n<!<!<!-- a -->-- b -->-- c -->text\n\n## A'), 'text');
  assert.ok(!leadSummary('# T\n\n<!<!-- a -->-- b -->\n').includes('<!--'));
});

test('memory_capture: kind lesson writes one line to learning/learned.md and no note; decision, fact and note are notes with the kind in the header; another kind is refused', async () => {
  // plan-exempt — plans/ms-261201-engine-public-ready/plan.md (C6, decided 2026-12-03): the learned_add tool became kind: lesson of memory_capture.
  await withBackend(async (backend, root) => {
    const bad = await callTool(backend, 'memory_capture', { text: 'copper kettle descaling', kind: 'preference' });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /kind must be/);
    assert.ok(!fs.existsSync(path.join(root, 'captures')), 'a refused kind writes nothing');

    const lesson = { kind: 'lesson', domain: 'kitchen', text: 'descale the copper kettle monthly', condition: 'the kettle takes much longer to boil than it used to', source: 'chat:1', verify: 'time one boil' };
    const saved = out(await callTool(backend, 'memory_capture', lesson));
    assert.deepEqual([saved.saved, saved.kind, saved.path], [true, 'lesson', 'learning/learned.md']);
    assert.ok(!fs.existsSync(path.join(root, 'captures')), 'a lesson is not also a note');
    assert.match(fs.readFileSync(path.join(root, 'learning', 'learned.md'), 'utf8'), /descale the copper kettle monthly/);

    const incomplete = await callTool(backend, 'memory_capture', { ...lesson, verify: undefined, text: 'a different lesson about kettles' });
    assert.equal(incomplete.isError, true, 'a lesson without how to verify it is refused');

    const plain = out(await callTool(backend, 'memory_capture', { text: 'the kettle is in the left cupboard' }));
    const explicit = out(await callTool(backend, 'memory_capture', { text: 'the whisk is in the right drawer', kind: 'note' }));
    for (const r of [plain, explicit]) assert.ok(r.saved && r.path.startsWith('captures/'), r.path);
    const decision = out(await callTool(backend, 'memory_capture', { text: 'the weekly review moves to Thursday', kind: 'decision', title: 'Weekly review day' }));
    const fact = out(await callTool(backend, 'memory_capture', { text: 'the office closes at six on Fridays', kind: 'fact' }));
    for (const [r, k] of [[decision, 'decision'], [fact, 'fact']]) {
      assert.ok(r.saved && r.path.startsWith('captures/'), r.path);
      assert.match(fs.readFileSync(path.join(root, r.path), 'utf8'), new RegExp(`^kind: ${k}$`, 'm'), `the kind is in the header of the ${k}`);
    }
    assert.doesNotMatch(fs.readFileSync(path.join(root, plain.path), 'utf8'), /^kind:/m, 'a plain note keeps the header it always had');
    assert.ok(out(await callTool(backend, 'memory_search', { query: 'weekly review Thursday' })).some((h) => h.path === decision.path), 'a decision is found by the next search');

    const sameText = out(await callTool(backend, 'memory_capture', { ...lesson, text: 'the kettle is in the left cupboard', condition: 'someone asks where the kettle is kept at home' }));
    assert.equal(sameText.saved, true, 'a lesson is not matched against notes');
  });
});
