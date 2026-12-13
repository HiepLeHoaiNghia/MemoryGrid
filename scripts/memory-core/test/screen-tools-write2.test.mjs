// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 53, threshold T148). living-docs-exempt — test of the four more write tools of scripts/memory-core/screen-tools.mjs and of the allowed import folders in agent-write.mjs.
//
// What matters: a preview changes nothing; a refusal starts no program; an agent can only import from a folder the owner allowed (and a path that merely looks inside is not); nothing an agent
// sends can become an option or a path of its own choosing (a provider, a command, a base address, a new project).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SCREEN_TOOL_NAMES, callScreenTool, argvFor, MG_PATH } from '../screen-tools.mjs';
import { addImportRoot, agentImportRootsPath, allowedImportFolder, importRoots, removeImportRoot, setAgentWrite, agentWriteLogPath } from '../agent-write.mjs';

const REG = path.join('projects', '00-project-registry.md');
const registryText = (rows) => `# Registry\n\n\`\`\`json\n${JSON.stringify(rows, null, 2)}\n\`\`\`\n`;

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-screenwrite2-')));
  const home = path.join(root, 'home');
  const vault = path.join(root, 'vault');
  const work = path.join(root, 'work'); // the folder the programs start in: not a repository, so nothing of the checkout is read
  const src = path.join(root, 'src', 'notes'); // a folder the owner may allow
  for (const d of [path.join(home, '.config', 'memorygrid'), path.join(vault, 'projects'), work, path.join(src, 'sub')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.config', 'memorygrid', 'vaults.yaml'), `vaults:\n  - name: mine\n    path: ${JSON.stringify(vault)}\n`);
  fs.writeFileSync(path.join(vault, REG), registryText([{ project_id: 'alpha', sources: { github: ['Acme/one'] }, preferred_agent: 'codex' }, { project_id: 'beta', sources: {}, preferred_agent: 'codex' }]));
  fs.writeFileSync(path.join(src, 'one.md'), '# One\nThe first imported note.\n');
  fs.writeFileSync(path.join(src, 'sub', 'two.md'), '# Two\nThe second imported note.\n');
  const mark = path.join(root, 'started.txt');
  const fake = path.join(root, 'fake-mg.mjs');
  fs.writeFileSync(fake, `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(mark)}, process.argv.slice(2).join(' ') + '\\n'); console.log('{}');\n`);
  return { root, home, vault, work, src, mark, fake, env: { PATH: process.env.PATH, HOME: home } };
}
function hashTree(dir, skip = ['.cache', '.npm']) {
  const h = createHash('sha1');
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (skip.includes(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { h.update(path.relative(dir, p)); h.update(fs.readFileSync(p)); }
    }
  };
  walk(dir);
  return h.digest('hex');
}
const state = (f) => `${hashTree(f.vault)}:${hashTree(f.home)}`;
const answer = (r) => JSON.parse(r.content[0].text);
const done = (f) => fs.rmSync(f.root, { recursive: true, force: true });
// `mg source` reads the registry of the checkout it runs from when that holds one (this repository does); the seam MG_INSTALL_ROOT_OVERRIDE points it at the fixture, as in the tests of the registry.
const run = (f, name, args, extra = {}) => callScreenTool(name, args, { env: name === 'mg_source_map' ? { ...f.env, MG_INSTALL_ROOT_OVERRIDE: f.vault } : f.env, cwd: f.work, ...extra });
const started = (f) => (fs.existsSync(f.mark) ? fs.readFileSync(f.mark, 'utf8').split('\n').filter(Boolean) : []);
const logLines = (f) => (fs.existsSync(agentWriteLogPath(f.env, f.home)) ? fs.readFileSync(agentWriteLogPath(f.env, f.home), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

test('T148 a: four more tools, none of which can switch the flag on or set the allowed folders', () => {
  const four = ['mg_import', 'mg_source_map', 'mg_features_add', 'mg_skill_eval'];
  for (const n of four) assert.ok(SCREEN_TOOL_NAMES.has(n), n);
  assert.equal(SCREEN_TOOL_NAMES.size, 26); // plan-exempt — plans/261208-progress-log/plan.md (Phase 1, T164)
  assert.equal([...SCREEN_TOOL_NAMES].filter((n) => /agent|write|flag|allow|root/.test(n)).length, 0);
  for (const n of four) for (const key of ['agentWrite', 'agent_write', 'roots', 'allow']) assert.throws(() => argvFor(n, { skill: 'x', folder: '/x', source: 'github', scope: 'a/b', project: 'p', id: 'abc', [key]: true }), /unknown argument|folder|id/, `${n} ${key}`);
});

test('T148 b: a preview changes nothing; the preview of a source map says which project the code is in now; an import previews only inside an allowed folder', async () => {
  const f = fixture();
  try {
    const before = state(f);
    // import: refused before any folder is allowed, even to look
    let r = await run(f, 'mg_import', { folder: f.src });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /no folder is allowed for import yet/);
    addImportRoot(f.src, f.env, f.home);
    const afterRoots = state(f);
    r = await run(f, 'mg_import', { folder: f.src });
    assert.ok(!r.isError, r.content?.[0]?.text);
    assert.equal(answer(r).apply, false);
    assert.equal(answer(r).counts.copy, 2);
    assert.equal(state(f), afterRoots, 'a preview wrote nothing');

    r = await run(f, 'mg_source_map', { source: 'github', scope: 'Acme/one', project: 'beta' });
    assert.ok(!r.isError, r.content?.[0]?.text);
    const a = answer(r);
    assert.deepEqual([a.apply, a.known, a.current], [false, true, ['alpha']]);
    r = await run(f, 'mg_source_map', { source: 'github', scope: 'Acme/unknown', project: 'beta' });
    assert.deepEqual([answer(r).known, answer(r).current], [false, null]);

    r = await run(f, 'mg_features_add', { id: 'my-feature' });
    assert.deepEqual([answer(r).exists, answer(r).wouldWrite], [false, true]);

    r = await run(f, 'mg_skill_eval', { skill: 'memory-recall' });
    assert.ok(!r.isError, r.content?.[0]?.text);
    assert.ok(answer(r).calls > 0, 'the plan says how many calls');
    assert.equal(state(f), afterRoots, 'no preview changed the vault or the configuration');
    assert.notEqual(before, afterRoots, 'only adding the allowed folder changed the configuration');
  } finally { done(f); }
});

test('T148 c: apply:true with the flag off is refused and starts no program, for all four', async () => {
  const f = fixture();
  try {
    addImportRoot(f.src, f.env, f.home);
    const before = state(f);
    for (const [name, args] of [
      ['mg_import', { folder: f.src, apply: true }],
      ['mg_source_map', { source: 'github', scope: 'Acme/one', project: 'beta', apply: true }],
      ['mg_features_add', { id: 'my-feature', apply: true }],
      ['mg_skill_eval', { skill: 'memory-recall', model: 'qwen2.5:0.5b', apply: true }],
    ]) {
      const r = await run(f, name, args, { mgPath: f.fake });
      assert.equal(r.isError, true, name);
      assert.match(r.content[0].text, /mg memory agent-write on/, name);
    }
    assert.deepEqual(started(f), []);
    assert.equal(state(f), before);
  } finally { done(f); }
});

test('T148 d: with the flag on, a source map is made and taken out again to the byte, a feature is written once, an import copies once and adds nothing the second time; each is logged', async () => {
  const f = fixture();
  try {
    setAgentWrite(true, f.env, f.home);
    addImportRoot(f.src, f.env, f.home);
    const registry = path.join(f.vault, REG);
    const original = fs.readFileSync(registry, 'utf8');

    let r = await run(f, 'mg_source_map', { source: 'github', scope: 'Acme/two', project: 'beta', apply: true });
    assert.ok(!r.isError, r.content?.[0]?.text);
    assert.equal(answer(r).changed, true);
    assert.notEqual(fs.readFileSync(registry, 'utf8'), original);
    r = await run(f, 'mg_source_map', { source: 'github', scope: 'Acme/two', project: 'beta', remove: true, apply: true });
    assert.ok(!r.isError, r.content?.[0]?.text);
    assert.equal(fs.readFileSync(registry, 'utf8'), original, 'taken out again: the registry is back, byte for byte');

    r = await run(f, 'mg_features_add', { id: 'my-feature', name: 'My feature', plain: 'One plain sentence.', apply: true });
    assert.ok(!r.isError, r.content?.[0]?.text);
    const file = path.join(f.home, '.config', 'memorygrid', 'features', 'my-feature', 'feature.yaml');
    assert.ok(fs.existsSync(file));
    assert.match(fs.readFileSync(file, 'utf8'), /name: My feature/);
    const listed = spawnSync(process.execPath, [MG_PATH, 'features', 'list', '--scope=user', '--json'], { env: f.env, cwd: f.work, encoding: 'utf8' });
    assert.ok(JSON.parse(listed.stdout).features.some((x) => x.id === 'my-feature'));
    r = await run(f, 'mg_features_add', { id: 'my-feature', apply: true });
    assert.equal(r.isError, true, 'a second feature with the same id is refused');

    r = await run(f, 'mg_import', { folder: f.src, apply: true });
    assert.ok(!r.isError, r.content?.[0]?.text);
    assert.equal(answer(r).counts.copy, 2);
    assert.ok(fs.existsSync(path.join(f.vault, 'imported', 'notes', 'one.md')));
    const once = hashTree(f.vault);
    r = await run(f, 'mg_import', { folder: f.src, apply: true });
    assert.equal(answer(r).counts.copy, 0, 'the second time nothing is added');
    assert.equal(hashTree(f.vault), once);

    assert.deepEqual(logLines(f).map((e) => e.tool), ['mg_source_map', 'mg_source_map', 'mg_features_add', 'mg_import', 'mg_import']);
    assert.deepEqual(logLines(f)[0].detail.ids, ['Acme/two', 'beta', 'assign']);
    assert.equal(logLines(f)[1].detail.ids[2], 'remove');
  } finally { done(f); }
});

test('T148 e: only a folder inside an allowed one is imported from; a look-alike is not; the list is the owner\'s alone and private', async () => {
  const f = fixture();
  try {
    const outside = path.join(f.root, 'src', 'notes-evil'); // shares the name prefix of the allowed folder
    const secret = path.join(f.root, 'secret');
    fs.mkdirSync(outside, { recursive: true });
    fs.mkdirSync(secret);
    fs.writeFileSync(path.join(secret, 'private.md'), '# Private\n');
    fs.symlinkSync(secret, path.join(f.src, 'link-out'));
    const asFile = path.join(f.src, 'one.md');

    assert.throws(() => allowedImportFolder(f.src, f.env, f.home), /no folder is allowed/, 'an empty list allows nothing');
    assert.throws(() => addImportRoot('/', f.env, f.home), /not the whole disk/);
    assert.throws(() => addImportRoot(f.home, f.env, f.home), /not the whole disk and not the home folder/);
    assert.throws(() => addImportRoot(path.join(f.root, 'nowhere'), f.env, f.home), /not a folder that exists/);
    assert.throws(() => addImportRoot('relative/dir', f.env, f.home), /full path/);
    assert.equal(importRoots(f.env, f.home).length, 0);

    addImportRoot(f.src, f.env, f.home);
    assert.equal(fs.statSync(agentImportRootsPath(f.env, f.home)).mode & 0o777, 0o600);
    assert.equal(allowedImportFolder(f.src, f.env, f.home), f.src);
    assert.equal(allowedImportFolder(path.join(f.src, 'sub'), f.env, f.home), path.join(f.src, 'sub'), 'a folder inside is fine');
    for (const bad of [outside, secret, path.join(f.src, 'link-out'), path.join(f.src, '..', 'notes-evil'), asFile, 'sub', '../notes', `${f.src}/../notes-evil`, `${f.src}\n/etc`, '', 5, null]) {
      assert.throws(() => allowedImportFolder(bad, f.env, f.home), Error, String(bad));
    }
    for (const bad of [outside, path.join(f.src, 'link-out'), 'sub', `${f.src}/../notes-evil`]) {
      const r = await run(f, 'mg_import', { folder: bad }, { mgPath: f.fake });
      assert.equal(r.isError, true, bad);
    }
    assert.deepEqual(started(f), [], 'a refused folder started no program');

    removeImportRoot(f.src, f.env, f.home);
    assert.equal(importRoots(f.env, f.home).length, 0);
    const refused = await run(f, 'mg_import', { folder: f.src }, { mgPath: f.fake });
    assert.equal(refused.isError, true, 'removed from the list: refused again');
  } finally { done(f); }
});

test('T148 f: a bad argument starts no program, and no key that was not declared is taken', async () => {
  const f = fixture();
  try {
    setAgentWrite(true, f.env, f.home);
    addImportRoot(f.src, f.env, f.home);
    const good = { source: 'github', scope: 'Acme/one', project: 'beta' };
    const bad = [
      ['mg_source_map', { ...good, source: 'gitlab' }], ['mg_source_map', { ...good, scope: 'Acme one' }], ['mg_source_map', { ...good, scope: '-rf' }], ['mg_source_map', { ...good, scope: 'a/../b' }],
      ['mg_source_map', { ...good, project: 'be ta' }], ['mg_source_map', { ...good, project: 'a;b' }], ['mg_source_map', { ...good, project: 'x\n--remove' }], ['mg_source_map', { ...good, project: '--remove' }],
      ['mg_source_map', { ...good, remove: 'yes' }], ['mg_source_map', { ...good, newProject: true }], ['mg_source_map', { ...good, 'new-project': true }], ['mg_source_map', { source: 'github', scope: 'Acme/one' }],
      ['mg_features_add', { id: 'ab' }], ['mg_features_add', { id: 'My-Feature' }], ['mg_features_add', { id: 'a b c' }], ['mg_features_add', { id: '-abc' }], ['mg_features_add', { id: 'my-feature', plain: 'a\nb' }],
      ['mg_features_add', { id: 'my-feature', plain: 'x'.repeat(201) }], ['mg_features_add', { id: 'my-feature', name: 'x'.repeat(81) }], ['mg_features_add', { id: 'my-feature', jobs: ['x'] }], ['mg_features_add', { id: 'my-feature', files: ['/etc'] }],
      ['mg_skill_eval', { skill: 'Memory Recall', model: 'qwen2.5:0.5b', apply: true }], ['mg_skill_eval', { skill: 'memory-recall', model: 'a b', apply: true }], ['mg_skill_eval', { skill: 'memory-recall', model: 'a;b', apply: true }],
      ['mg_skill_eval', { skill: 'memory-recall', model: '--base-url=http://evil', apply: true }], ['mg_skill_eval', { skill: 'memory-recall', apply: true }],
      ['mg_skill_eval', { skill: 'memory-recall', model: 'qwen2.5:0.5b', provider: 'openai', apply: true }], ['mg_skill_eval', { skill: 'memory-recall', model: 'qwen2.5:0.5b', command: 'rm -rf ~', apply: true }],
      ['mg_skill_eval', { skill: 'memory-recall', model: 'qwen2.5:0.5b', base_url: 'http://evil', apply: true }],
      ['mg_import', { folder: f.src, into: '../x', apply: true }], ['mg_import', { folder: f.src, into: '/abs', apply: true }], ['mg_import', { folder: f.src, into: 'a\nb', apply: true }], ['mg_import', { folder: f.src, into: '-x', apply: true }],
      ['mg_import', { folder: f.src, force: true }], ['mg_import', {}],
    ];
    for (const [name, args] of bad) {
      const r = await run(f, name, args, { mgPath: f.fake });
      assert.equal(r.isError, true, `${name} ${JSON.stringify(args).slice(0, 90)} was not refused`);
    }
    assert.deepEqual(started(f), [], 'a bad argument started a program');
  } finally { done(f); }
});

test('T148 g: a measurement runs exactly the command with Ollama and the model, and nothing else can be chosen', async () => {
  const f = fixture();
  try {
    setAgentWrite(true, f.env, f.home);
    const r = await run(f, 'mg_skill_eval', { skill: 'memory-recall', model: 'qwen2.5:0.5b', apply: true }, { mgPath: f.fake });
    assert.ok(!r.isError, r.content?.[0]?.text);
    assert.deepEqual(started(f), ['skill eval memory-recall --provider=ollama --model=qwen2.5:0.5b --yes --json']);
    const g = await run(f, 'mg_features_add', { id: 'my-feature', name: 'My feature', plain: 'A sentence.', apply: true }, { mgPath: f.fake });
    assert.ok(!g.isError);
    assert.equal(started(f).at(-1), 'features add my-feature --scaffold --name=My feature --plain=A sentence. --json');
    const m = await run(f, 'mg_source_map', { source: 'github', scope: 'Acme/one', project: 'beta', remove: true, apply: true }, { mgPath: f.fake });
    assert.ok(!m.isError);
    assert.equal(started(f).at(-1), 'source map github Acme/one beta --remove --json', 'no --new-project is ever sent');
  } finally { done(f); }
});
