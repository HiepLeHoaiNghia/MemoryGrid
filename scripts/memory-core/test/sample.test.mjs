// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 19, thresholds T31 to T33). living-docs-exempt — see the plan.
// The sample vault is counted by the engine's own commands, not by the file that makes it: the planted numbers must come out of hygiene, review, conflicts and so on.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeSample, useSample, dropSample, sampleState, sampleTexts, MARKER, SAMPLE_COUNTS } from '../sample.mjs';
import { runHygiene } from '../hygiene.mjs';
import { review } from '../review.mjs';
import { consolidate } from '../consolidate.mjs';
import { conflicts } from '../conflicts.mjs';
import { dream } from '../dream.mjs';
import { importFolder } from '../import.mjs';
import { createCaptureKg } from '../tier0/capture-kg.mjs';
import { readVaultConfig } from '../vault-config.mjs';
import { scanDir } from '../../agent-config/scan-stale-skills.mjs';
import { scanText } from '../../policy-checks/lib/secret-scan.mjs';

const temp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-sample-'));
const tree = (root) => Object.fromEntries(fs.readdirSync(root, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(root, f)).isFile()).sort()
  .map((f) => [f, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex')]));

test('T31: the engine\'s own commands find exactly the planted things', async () => {
  const dir = temp();
  try {
    const { vault, importFolder: src, notes } = writeSample({ into: dir });
    assert.ok(notes >= 40 && notes <= 60, `${notes} notes`);
    const folders = new Set(fs.readdirSync(vault, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name));
    assert.ok(folders.size >= 4, [...folders].join());
    const h = await runHygiene(vault);
    assert.equal(h.counts.broken_links, SAMPLE_COUNTS.brokenLinks);
    assert.equal(h.counts.duplicate_groups, SAMPLE_COUNTS.duplicateGroups);
    const r = review(vault, { days: 180 });
    assert.ok(r.old_notes >= 5, `${r.old_notes} old`);
    assert.equal(r.notes[0].path, 'van-hanh/nha-cung-cap-bot.md', 'the note most linked to comes first');
    assert.equal(r.notes[0].linked_from, 4);
    assert.ok(consolidate(vault).count >= 3);
    const c = conflicts(vault);
    assert.equal(c.facts.length, SAMPLE_COUNTS.factConflicts);
    assert.equal(c.notes.total, SAMPLE_COUNTS.conflictPairs);
    const kg = createCaptureKg({ root: vault, reindexPaths: () => [] }).kgList().facts;
    assert.equal(kg.length, SAMPLE_COUNTS.facts);
    assert.equal(kg.filter((f) => f.valid_to).length, 1);
    const skills = Object.fromEntries((await scanDir(path.join(vault, 'skills-learned'))).map((s) => [s.name ?? s.dir ?? s.skill, s.status]));
    assert.deepEqual(Object.values(skills).sort(), ['fresh', 'stale']);
    const fresh = fs.readdirSync(vault, { recursive: true }).map(String).filter((f) => f.endsWith('.md')).filter((f) => Date.now() - fs.statSync(path.join(vault, f)).mtimeMs < 86_400_000);
    assert.ok(fresh.filter((f) => f.startsWith('captures/')).length >= 3, 'three notes written today');
    const pre = importFolder({ source: src, vault });
    assert.equal(pre.counts.copy + pre.counts.already + pre.counts.skipped, SAMPLE_COUNTS.importFiles);
    assert.equal(pre.counts.copy, SAMPLE_COUNTS.importFiles, 'all three would be copied');
    assert.equal(pre.files.find((f) => f.path === 'danh-sach-dung-cu.md').target, 'imported/to-import/danh-sach-dung-cu-2.md', 'the file whose name is taken gets a new name, never the old one');
    importFolder({ source: src, vault, apply: true });
    assert.match(fs.readFileSync(path.join(vault, 'imported/to-import/danh-sach-dung-cu.md'), 'utf8'), /sổ tay cũ của thợ chính/, 'the older note keeps its text');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the first topic of the topics tab is not made of the engine\'s own fact tables', () => {
  const dir = temp();
  try {
    const { vault } = writeSample({ into: dir });
    const r = dream(vault);
    assert.ok(r.clusters.length > 0);
    for (const c of r.clusters) assert.ok(c.notes.every((n) => !n.path.startsWith('kg/')), `${c.theme} holds a kg note`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T32: a folder with other files is refused and not touched; a sample folder is regenerated without touching other files', () => {
  const dir = temp();
  try {
    fs.writeFileSync(path.join(dir, 'mine.txt'), 'my own file\n');
    const before = tree(dir);
    assert.throws(() => writeSample({ into: dir }), /not empty/);
    assert.deepEqual(tree(dir), before);
    fs.rmSync(path.join(dir, 'mine.txt'));
    writeSample({ into: dir });
    fs.writeFileSync(path.join(dir, 'notes', 'mine.md'), 'a note of the person that must survive\n');
    fs.writeFileSync(path.join(dir, 'outside.txt'), 'outside the sample\n');
    const first = tree(dir);
    writeSample({ into: dir });
    const second = tree(dir);
    assert.ok(second['notes/mine.md'] && second['outside.txt'], 'the person\'s files are still there');
    for (const f of Object.keys(first)) if (!['notes/mine.md', 'outside.txt'].includes(f) && !f.startsWith('notes/captures/') && !f.startsWith('notes/kg/') && f !== MARKER) assert.equal(second[f], first[f], `${f} differs after a second run`);
    const kg = createCaptureKg({ root: path.join(dir, 'notes'), reindexPaths: () => [] }).kgList().facts;
    assert.equal(kg.length, SAMPLE_COUNTS.facts, 'facts are not doubled by a second run');
    assert.equal(Object.keys(second).filter((f) => f.startsWith('notes/captures/')).length, 3, 'the three notes of today are not written twice');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T32: no machine path, no e-mail address, no key in any text of the sample', () => {
  for (const t of sampleTexts()) {
    assert.doesNotMatch(t, /\/(?:Users|home)\/[A-Za-z]/);
    assert.doesNotMatch(t, /[\w.+-]+@[\w-]+\.[\w.]+/);
    assert.equal(scanText(t).findings.length, 0, 'the secret scan finds nothing in the sample');
  }
});

const VAULTS = 'vaults:\n  # my notes\n  - name: mine\n    path: "/tmp/x"\n';

for (const [label, original] of [['ends with a newline', VAULTS], ['has no newline at the end', VAULTS.trimEnd()], ['uses four-space indentation', 'vaults:\n    - name: mine\n      path: "/tmp/x"\n']]) {
  test(`T33: use adds one entry as text and drop returns the file byte for byte (file ${label})`, () => {
    const dir = temp();
    try {
      const mine = path.join(dir, 'mine');
      fs.mkdirSync(mine);
      const file = path.join(dir, 'vaults.yaml');
      fs.writeFileSync(file, original.replace('/tmp/x', mine));
      const bytes = fs.readFileSync(file, 'utf8');
      const into = path.join(dir, 'sample');
      writeSample({ into });
      const added = useSample({ into, file });
      assert.equal(added.changed, true);
      assert.ok(fs.readFileSync(file, 'utf8').startsWith(bytes.trimEnd()), 'the old bytes are still at the start');
      const cfg = readVaultConfig({ file });
      assert.deepEqual(cfg.vaults.map((v) => v.name), ['mine', 'sample']);
      assert.equal(cfg.vaults[0].mode, 'read-write');
      assert.equal(useSample({ into, file }).changed, false, 'a second use changes nothing');
      assert.equal(sampleState({ into, file }).used, true);
      assert.equal(dropSample({ file }).changed, true);
      assert.equal(fs.readFileSync(file, 'utf8'), bytes);
      assert.equal(sampleState({ into, file }).used, false);
      const again = dropSample({ file });
      assert.equal(again.changed, false);
      assert.equal(fs.readFileSync(file, 'utf8'), bytes, 'a drop with nothing to drop writes nothing');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

test('T33: with no vaults file the sample becomes the only vault, and drop removes the file it made', () => {
  const dir = temp();
  try {
    const file = path.join(dir, 'cfg', 'vaults.yaml');
    const into = path.join(dir, 'sample');
    writeSample({ into });
    const r = useSample({ into, file });
    assert.equal(r.created, true);
    assert.deepEqual(readVaultConfig({ file }).vaults.map((v) => [v.name, v.mode]), [['sample', 'read-write']]);
    assert.equal(dropSample({ file }).removedFile, true);
    assert.equal(fs.existsSync(file), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T33: a file that already has a vault called "sample", or that has something after the vaults list, is refused and not changed', () => {
  const dir = temp();
  try {
    const into = path.join(dir, 'sample');
    writeSample({ into });
    const foreign = path.join(dir, 'a.yaml');
    fs.writeFileSync(foreign, `vaults:\n  - name: sample\n    path: "${dir}"\n`);
    assert.throws(() => useSample({ into, file: foreign }), /already has a vault named "sample"/);
    const after = path.join(dir, 'b.yaml');
    fs.writeFileSync(after, `vaults:\n  - name: mine\n    path: "${dir}"\nother: 1\n`);
    const bytes = fs.readFileSync(after, 'utf8');
    assert.throws(() => useSample({ into, file: after }), /not the last thing/);
    assert.equal(fs.readFileSync(after, 'utf8'), bytes);
    assert.throws(() => useSample({ into: path.join(dir, 'nowhere'), file: after }), /not a sample vault/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
