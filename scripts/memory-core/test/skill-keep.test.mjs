// plan-exempt — plans/261217-skills-everywhere/plan.md (Phase 1, T1 to T4). living-docs-exempt — see the plan and docs/features/memory/memory-core/feature.md.
//
// Skills an agent host installed on the machine (`~/.claude/skills` and the like) are listed next to the others, and `keepSkills` stores them in the vault.
// Nothing is written without apply, nothing is overwritten, and a skill with something that looks like a secret is refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installedSkills, listSkills } from '../skills.mjs';
import { keepSkills } from '../skill-keep.mjs';
import { skillBoardFor } from '../skill-board.mjs';

const temp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-keep-'));
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const skillText = (name, description = 'Does a thing. Use when the user asks for it.') => `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n# ${name}\n\nSteps.\n`;

/** A machine: a home with the three host folders, a vault, an engine folder with one shipped skill. */
function machine() {
  const home = temp();
  const vault = temp();
  const root = temp();
  write(path.join(root, '.agents', 'skills', 'ext-shipped', 'SKILL.md'), skillText('shipped'));
  return { home, vault, root, done: () => [home, vault, root].forEach((d) => fs.rmSync(d, { recursive: true, force: true })) };
}
const host = (m, which, name, text = skillText(name)) => write(path.join(m.home, which, 'skills', name, 'SKILL.md'), text);

test('T1 installed skills of the three host folders are found, merged by name, and the ones already stored or shipped are left out', async () => {
  const m = machine();
  try {
    host(m, '.claude', 'review-diff');
    host(m, '.codex', 'review-diff');
    host(m, '.agents', 'plan-trip');
    host(m, '.claude', 'already-kept');
    host(m, '.claude', 'shipped');
    write(path.join(m.vault, 'skills-learned', 'already-kept', 'SKILL.md'), skillText('already-kept'));
    host(m, '.claude', '.hidden');
    host(m, '.claude', '_shared');
    write(path.join(m.home, '.claude', 'skills', 'no-skill-file', 'notes.md'), 'x');
    const real = path.join(m.home, 'elsewhere', 'linked-skill');
    write(path.join(real, 'SKILL.md'), skillText('linked-skill'));
    fs.symlinkSync(real, path.join(m.home, '.codex', 'skills', 'linked-skill'));
    const found = installedSkills({ home: m.home, root: m.root, vault: m.vault });
    assert.deepEqual(found.map((s) => s.name), ['linked-skill', 'plan-trip', 'review-diff']);
    assert.deepEqual(found.find((s) => s.name === 'review-diff').hosts, ['claude', 'codex']);
    assert.deepEqual(found.find((s) => s.name === 'linked-skill').hosts, ['codex']);
  } finally { m.done(); }
});

test('T2 listSkills has them under installed and the board has a row for each one that is not stored', async () => {
  const m = machine();
  try {
    host(m, '.claude', 'review-diff');
    const list = await listSkills({ root: m.root, vault: m.vault, home: m.home });
    assert.deepEqual(list.installed.map((s) => s.name), ['review-diff']);
    const board = await skillBoardFor({ root: m.root, vault: m.vault, vaultName: 'notes', home: m.home, usageFile: path.join(m.home, 'none.jsonl') });
    const row = board.skills.find((s) => s.name === 'review-diff');
    assert.ok(row, 'a row for the installed skill');
    assert.equal(row.category, 'installed');
    assert.equal(row.docPath, null, 'its text is not in the vault yet');
    assert.ok(board.skills.some((s) => s.category === 'engine'), 'the shipped skill is still there');
  } finally { m.done(); }
});

test('T3 keep without apply writes nothing; with apply the copy equals the source and a second run copies nothing', async () => {
  const m = machine();
  try {
    host(m, '.claude', 'review-diff');
    write(path.join(m.home, '.claude', 'skills', 'review-diff', 'references', 'checklist.md'), '- one\n- two\n');
    const preview = await keepSkills({ home: m.home, root: m.root, vault: m.vault, names: [], apply: false });
    assert.equal(preview.applied, false);
    assert.deepEqual(preview.items.map((i) => [i.name, i.status, i.files]), [['review-diff', 'ready', 2]]);
    assert.ok(!fs.existsSync(path.join(m.vault, 'skills-learned')), 'a preview writes nothing');
    const done = await keepSkills({ home: m.home, root: m.root, vault: m.vault, names: ['review-diff'], apply: true });
    assert.deepEqual(done.kept, ['review-diff']);
    const dest = path.join(m.vault, 'skills-learned', 'review-diff');
    assert.equal(fs.readFileSync(path.join(dest, 'SKILL.md'), 'utf8'), skillText('review-diff'));
    assert.equal(fs.readFileSync(path.join(dest, 'references', 'checklist.md'), 'utf8'), '- one\n- two\n');
    const again = await keepSkills({ home: m.home, root: m.root, vault: m.vault, names: [], apply: true });
    assert.deepEqual(again.kept, [], 'nothing left to keep: the skill is stored now');
  } finally { m.done(); }
});

test('T4 a skill folder that is a link is copied from where it points; a link inside is skipped; .git, node_modules and big files are left out', async () => {
  const m = machine();
  try {
    const real = path.join(m.home, 'repo', 'review-diff');
    write(path.join(real, 'SKILL.md'), skillText('review-diff'));
    write(path.join(real, '.git', 'config'), 'x');
    write(path.join(real, 'node_modules', 'a', 'index.js'), 'x');
    write(path.join(real, 'big.bin'), 'x'.repeat(1_100_000));
    fs.writeFileSync(path.join(m.home, 'outside.txt'), 'private');
    fs.symlinkSync(path.join(m.home, 'outside.txt'), path.join(real, 'link.txt'));
    fs.mkdirSync(path.join(m.home, '.claude', 'skills'), { recursive: true });
    fs.symlinkSync(real, path.join(m.home, '.claude', 'skills', 'review-diff'));
    const done = await keepSkills({ home: m.home, root: m.root, vault: m.vault, names: ['review-diff'], apply: true });
    assert.deepEqual(done.kept, ['review-diff']);
    const dest = path.join(m.vault, 'skills-learned', 'review-diff');
    assert.deepEqual(fs.readdirSync(dest).sort(), ['SKILL.md'], 'only the skill text came across');
    const item = done.items[0];
    assert.ok(item.skipped.some((s) => /link\.txt/.test(s)) && item.skipped.some((s) => /big\.bin/.test(s)), 'what was left out is told');
    assert.ok(!fs.readFileSync(path.join(dest, 'SKILL.md'), 'utf8').includes('private'));
  } finally { m.done(); }
});

// plan-exempt — plans/261217-skills-everywhere/plan.md (Phase 1, T4): measured on the owner's machine, 69 of 111 installed skills break the specification; they are kept with a warning.
test('T5 refusals: a secret-looking text; a skill that breaks the specification is kept with a warning (measured: 69 of 111 real installed skills do)', async () => {
  const m = machine();
  try {
    host(m, '.claude', 'stored');
    write(path.join(m.vault, 'skills-learned', 'stored', 'SKILL.md'), skillText('stored'));
    host(m, '.claude', 'broken', '---\nname: Other Name\n---\nno description and the name differs\n');
    host(m, '.claude', 'leaky', skillText('leaky') + `export TOKEN=${'ghp'}_${'abcdefghijklmnopqrstuvwxyz0123456789'}\n`);
    host(m, '.claude', 'fine');
    const r = await keepSkills({ home: m.home, root: m.root, vault: m.vault, names: ['broken', 'leaky', 'fine'], apply: true });
    assert.deepEqual(r.kept, ['broken', 'fine']);
    const by = Object.fromEntries(r.items.map((i) => [i.name, i]));
    assert.equal(by.broken.status, 'kept');
    assert.ok(by.broken.warnings.length > 0 && /SKILL\.md/.test(by.broken.warnings[0]), 'the specification problems are told, not hidden');
    assert.deepEqual(by.fine.warnings, []);
    assert.equal(by.leaky.status, 'refused');
    assert.match(by.leaky.reason, /secret/);
    assert.ok(!JSON.stringify(r).includes('abcdefghijklmnopqrstuvwxyz0123456789'), 'the value is never echoed');
    assert.ok(!fs.existsSync(path.join(m.vault, 'skills-learned', 'leaky')), 'a secret-looking skill is not copied');
    await assert.rejects(() => keepSkills({ home: m.home, root: m.root, vault: m.vault, names: ['../x'], apply: true }), /not a plain name/);
    await assert.rejects(() => keepSkills({ home: m.home, root: m.root, vault: m.vault, names: ['nope'], apply: true }), /no installed skill named "nope"/);
    await assert.rejects(() => keepSkills({ home: m.home, root: m.root, vault: undefined, names: [], apply: true }), /no vault/);
    const stored = await keepSkills({ home: m.home, root: m.root, vault: m.vault, names: ['stored'], apply: true }).catch((e) => e);
    assert.ok(stored instanceof Error && /already stored|no installed skill/.test(stored.message), 'a stored skill is not offered again');
  } finally { m.done(); }
});
