// plan-exempt — plans/261208-progress-log/plan.md (Phase 1, threshold T164). living-docs-exempt — test of the two progress tools of scripts/memory-core/screen-tools.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { argvFor, callScreenTool, MG_PATH, SCREEN_TOOL_DEFS } from '../screen-tools.mjs';
import { addProgress, watchProject } from '../progress.mjs';
process.env.MG_PROGRESS_HOST = 'testhost'; // plan-exempt — plans/261210-progress-writers/plan.md (Phase 2, T260): a fixed machine name, here and in the program each call starts, so the file names are fixed

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-progresstool-')));
  const home = path.join(root, 'home');
  const vault = path.join(root, 'vault');
  const work = path.join(root, 'work');
  for (const d of [path.join(home, '.config', 'memorygrid'), vault, work]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(home, '.config', 'memorygrid', 'vaults.yaml'), `vaults:\n  - name: main\n    path: ${JSON.stringify(vault)}\n    mode: read-write\n`);
  const mark = path.join(root, 'started.txt');
  const fake = path.join(root, 'fake-mg.mjs');
  fs.writeFileSync(fake, `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(mark)}, process.argv.slice(2).join(' ') + '\\n'); console.log('{}');\n`);
  const env = { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), MG_PROGRESS_HOST: 'testhost' };
  const switchOn = () => fs.writeFileSync(path.join(home, '.config', 'memorygrid', 'agent-write'), 'on\n');
  return { root, home, vault, work, mark, fake, env, switchOn };
}
const done = (f) => fs.rmSync(f.root, { recursive: true, force: true });
const text = (r) => JSON.parse(r.content[0].text);

test('T164 a: the screen tools are 26 (24 before, plus the two progress tools), so with the eleven memory tools the server lists 37; the progress tools have a closed status list', () => {
  assert.equal(SCREEN_TOOL_DEFS.length, 26);
  const add = SCREEN_TOOL_DEFS.find((d) => d.name === 'mg_progress_add');
  const read = SCREEN_TOOL_DEFS.find((d) => d.name === 'mg_progress');
  assert.ok(add && read);
  assert.deepEqual(add.inputSchema.properties.status.enum, ['planned', 'in-progress', 'blocked', 'done', 'note']);
  assert.deepEqual(add.inputSchema.required, ['status', 'text'], 'project may be left out: the working folder names it (plan 261209-progress-route, T193)');
  assert.equal(add.inputSchema.properties.new.type, 'boolean');
  assert.equal(add.inputSchema.additionalProperties, false);
  assert.match(read.description, /^Read only\. Changes nothing\./);
});

test('T164 b: a preview shows the line and writes nothing; apply with the switch off is refused and starts no program; with the switch on it adds the line and writes the log', async () => {
  const f = fixture();
  try {
    const args = { project: 'tripplanner', status: 'in-progress', text: '- dash first, built level 3', metrics: ['fps=58'] };
    const preview = text(await callScreenTool('mg_progress_add', args, { env: f.env, cwd: f.work }));
    assert.equal(preview.apply, false);
    assert.match(preview.wouldWrite, /^- \d{4}-\d{2}-\d{2} \d{2}:\d{2} \| in-progress \| - dash first, built level 3 \| fps=58$/);
    assert.equal(preview.exists, false);
    assert.equal(fs.existsSync(path.join(f.vault, 'progress')), false, 'a preview writes nothing');

    const refused = await callScreenTool('mg_progress_add', { ...args, apply: true }, { env: f.env, cwd: f.work, mgPath: f.fake });
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /"Agents may write" is off/);
    assert.equal(fs.existsSync(f.mark), false, 'the refusal started no program');
    assert.equal(fs.existsSync(path.join(f.vault, 'progress')), false);

    f.switchOn();
    const applied = await callScreenTool('mg_progress_add', { ...args, apply: true }, { env: f.env, cwd: f.work });
    assert.ok(!applied.isError, applied.content?.[0]?.text);
    const file = fs.readFileSync(path.join(f.vault, 'progress', 'tripplanner', 'testhost.md'), 'utf8');
    assert.match(file, /\| in-progress \| - dash first, built level 3 \| fps=58\n$/, 'a text that starts with a dash is stored as text');
    const log = fs.readFileSync(path.join(f.home, '.config', 'memorygrid', 'agent-writes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(log.length, 1);
    assert.equal(log[0].tool, 'mg_progress_add');
    const again = text(await callScreenTool('mg_progress_add', { ...args, apply: false }, { env: f.env, cwd: f.work }));
    assert.equal(again.exists, true, 'a later preview knows the project has lines');
    assert.equal(again.last.text, '- dash first, built level 3');
  } finally { done(f); }
});

test('T164 c: a bad project, status, text, metric, or an argument that was not declared is refused before any program starts, and nothing is written', async () => {
  const f = fixture();
  try {
    f.switchOn();
    const good = { project: 'tripplanner', status: 'note', text: 'ok' };
    const bad = [
      { project: '../x' }, { project: 'A' }, { project: '' }, { project: 5 }, { status: 'finished' }, { status: undefined }, { text: 'two\nlines' }, { text: 'x'.repeat(301) }, { text: '' }, { text: 5 },
      { metrics: ['a=1', 'b=2', 'c=3', 'd=4', 'e=5', 'f=6'] }, { metrics: ['Bad=1'] }, { metrics: 'fps=58' }, { root: '/etc' }, { vault: 'x' }, { path: 'progress/x.md' }, { apply: 'yes' },
    ];
    for (const b of bad) {
      for (const apply of [false, true]) {
        const r = await callScreenTool('mg_progress_add', { ...good, apply, ...b }, { env: f.env, cwd: f.work, mgPath: f.fake });
        assert.equal(r.isError, true, JSON.stringify({ ...b, apply }));
      }
    }
    assert.equal(fs.existsSync(f.mark), false, 'no program was started');
    assert.equal(fs.existsSync(path.join(f.vault, 'progress')), false);
    assert.throws(() => argvFor('mg_progress_add', { ...good, project: '--x' }), /project must be/);
  } finally { done(f); }
});

test('T164 d: mg_progress answers what mg progress list prints for the same vaults, takes vault and stale_days, and carries the untrusted-text notice', async () => {
  const f = fixture();
  try {
    addProgress(f.vault, { project: 'old-game', status: 'blocked', text: 'waiting', now: new Date('2020-01-01T10:00:00') });
    addProgress(f.vault, { project: 'fresh-tool', status: 'in-progress', text: 'uploading' });
    const direct = JSON.parse(spawnSync(process.execPath, [MG_PATH, 'progress', 'list', '--json'], { env: f.env, cwd: f.work, encoding: 'utf8' }).stdout);
    const r = await callScreenTool('mg_progress', {}, { env: f.env, cwd: f.work, notice: 'UNTRUSTED NOTICE' });
    assert.deepEqual(text(r), direct);
    assert.equal(r.content[1].text, 'UNTRUSTED NOTICE');
    assert.deepEqual(text(r).projects.map((p) => `${p.project}:${p.stale}`), ['old-game:true', 'fresh-tool:false']);
    const tight = text(await callScreenTool('mg_progress', { stale_days: 3000 }, { env: f.env, cwd: f.work }));
    assert.equal(tight.projects.find((p) => p.project === 'old-game').stale, false, 'a line from 2020 is about 2,500 days old: not stale when the limit is 3000 days, stale at the default 7');
    assert.equal(text(await callScreenTool('mg_progress', { vault: 'main' }, { env: f.env, cwd: f.work })).projects.length, 2);
    const nope = await callScreenTool('mg_progress', { vault: 'nope' }, { env: f.env, cwd: f.work });
    assert.equal(nope.isError, true);
    assert.match(nope.content[0].text, /main/);
    for (const badArgs of [{ stale_days: 0 }, { stale_days: 4000 }, { vault: '../x' }, { path: '/etc' }]) assert.equal((await callScreenTool('mg_progress', badArgs, { env: f.env, cwd: f.work, mgPath: f.fake })).isError, true, JSON.stringify(badArgs));
    assert.equal(fs.existsSync(f.mark), false);
  } finally { done(f); }
});

// plan-exempt — plans/261209-progress-auto/plan.md (Phase 1, T172): what every session pays for to have these two tools in its list
test('T172: the two progress tools together take at most 1,800 characters of description and schema (they took 2,266, then 1,674; the limit moved to 1,800 for `new` and the optional project, plan 261209-progress-route T194), and there are still 37 tools; the vault argument of mg_progress says what it does', () => {
  const two = SCREEN_TOOL_DEFS.filter((d) => d.name.startsWith('mg_progress'));
  assert.equal(two.length, 2);
  // `annotations` (plan 261212-engine-oss-launch, Phase 2: +164 characters here) are not description or schema; their size is limited with the whole tool list in screen-tools-annotations.test.mjs.
  const chars = JSON.stringify(two.map(({ annotations, ...rest }) => rest)).length;
  console.log(`  the two progress tools: ${chars} characters (about ${Math.round(chars / 4)} tokens); the ${SCREEN_TOOL_DEFS.length} screen tools: ${JSON.stringify(SCREEN_TOOL_DEFS).length} characters`);
  assert.ok(chars <= 1800, `${chars} characters`);
  assert.equal(SCREEN_TOOL_DEFS.length + 11, 37);
  assert.match(two.find((d) => d.name === 'mg_progress').inputSchema.properties.vault.description, /all that are on/, 'it reads every vault that is on, and says so');
});

// plan-exempt — plans/261209-progress-route/plan.md (Phase 1, T193): the project comes from the working folder of the server when it is left out; a name that looks like another is refused unless new:true
test('T193: project may be left out (the working folder of the server names it); a preview writes nothing and says where the project came from; a name that looks like another is refused unless new:true; bad arguments start no program', async () => {
  const f = fixture();
  try {
    f.switchOn();
    const folder = path.join(f.root, 'game');
    fs.mkdirSync(path.join(folder, 'src'), { recursive: true });
    watchProject(f.vault, 'game', folder);
    addProgress(f.vault, { project: 'tripplanner', status: 'note', text: 'first' });
    const inFolder = { env: f.env, cwd: path.join(folder, 'src') };
    const base = { status: 'in-progress', text: 'built level 3' };

    const seen = text(await callScreenTool('mg_progress_add', base, inFolder));
    assert.equal(seen.project, 'game');
    assert.equal(seen.path, 'progress/game/testhost.md');
    assert.match(seen.wouldWrite, /\| in-progress \| built level 3$/);
    assert.equal(seen.from, 'working folder');
    assert.equal(fs.existsSync(path.join(f.vault, 'progress', 'game', 'testhost.md')), false, 'a preview writes nothing');

    const lost = text(await callScreenTool('mg_progress_add', base, { env: f.env, cwd: f.work }));
    assert.equal(lost.project, null);
    assert.deepEqual(lost.watched.map((w) => w.project), ['game']);
    assert.match(lost.note, /not inside a watched folder/);

    const applied = await callScreenTool('mg_progress_add', { ...base, apply: true }, inFolder);
    assert.ok(!applied.isError, applied.content?.[0]?.text);
    assert.match(fs.readFileSync(path.join(f.vault, 'progress', 'game', 'testhost.md'), 'utf8'), /\| in-progress \| built level 3\n$/);

    const nowhere = await callScreenTool('mg_progress_add', { ...base, apply: true }, { env: f.env, cwd: f.work });
    assert.equal(nowhere.isError, true);
    assert.match(nowhere.content[0].text, /not inside a watched folder/);

    const slipPreview = text(await callScreenTool('mg_progress_add', { ...base, project: 'trip-planner' }, inFolder));
    assert.equal(slipPreview.didYouMean, 'tripplanner');
    assert.match(slipPreview.note, /looks like "tripplanner".*new:true/);
    const slip = await callScreenTool('mg_progress_add', { ...base, project: 'trip-planner', apply: true }, inFolder);
    assert.equal(slip.isError, true);
    assert.match(slip.content[0].text, /did you mean "tripplanner"/);
    assert.equal(fs.existsSync(path.join(f.vault, 'progress', 'trip-planner', 'testhost.md')), false);
    const meant = await callScreenTool('mg_progress_add', { ...base, project: 'trip-planner', new: true, apply: true }, inFolder);
    assert.ok(!meant.isError, meant.content?.[0]?.text);
    assert.ok(fs.existsSync(path.join(f.vault, 'progress', 'trip-planner', 'testhost.md')));

    for (const bad of [{ new: 'yes' }, { new: 1 }, { path: '/etc' }, { vault: 'x' }, { project: '../x' }]) {
      const r = await callScreenTool('mg_progress_add', { ...base, ...bad, apply: true }, { env: f.env, cwd: f.work, mgPath: f.fake });
      assert.equal(r.isError, true, JSON.stringify(bad));
    }
    assert.equal(fs.existsSync(f.mark), false, 'a refused call started no program');
  } finally { done(f); }
});

// plan-exempt — plans/261210-default-project/plan.md (Phase 1, T280 c)
test('T280 c: mg_progress_add with no project and nothing watched previews the default project general, names the file it will write, writes nothing, and apply writes exactly there; with a watched folder elsewhere the old answer stays', async () => {
  const f = fixture();
  try {
    f.switchOn();
    const base = { status: 'note', text: 'call the roofer' };
    const elsewhere = { env: f.env, cwd: f.work };
    const seen = text(await callScreenTool('mg_progress_add', base, elsewhere));
    assert.equal(seen.project, 'general');
    assert.equal(seen.from, 'default');
    assert.equal(seen.path, 'progress/general/testhost.md');
    assert.match(seen.wouldWrite, /\| note \| call the roofer$/);
    assert.equal(fs.existsSync(path.join(f.vault, 'progress', 'general', 'testhost.md')), false, 'a preview writes nothing');
    const applied = await callScreenTool('mg_progress_add', { ...base, apply: true }, elsewhere);
    assert.ok(!applied.isError, applied.content?.[0]?.text);
    assert.match(fs.readFileSync(path.join(f.vault, 'progress', 'general', 'testhost.md'), 'utf8'), /\| note \| call the roofer\n$/, 'the line went to the file the preview named');

    const folder = path.join(f.root, 'game');
    fs.mkdirSync(folder);
    watchProject(f.vault, 'game', folder);
    const still = text(await callScreenTool('mg_progress_add', base, elsewhere));
    assert.equal(still.project, null, 'with something watched, the old answer: no project yet');
    assert.equal('from' in still, false);
    assert.deepEqual(still.watched.map((w) => w.project), ['game']);
  } finally { done(f); }
});
