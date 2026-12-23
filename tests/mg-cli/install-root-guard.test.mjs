// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 46, threshold T129). living-docs-exempt — test of vaultRoot() (lib/target-root.mjs) and fallbackVaultDir() (memory-core/vaults.mjs).
//
// In the engine app the install folder is INSIDE the signed app and the app starts its commands there. With no vault set up, `mg learned add`, `mg knowledge create`, `mg memory capture`,
// `kg add` and `import --apply` used to keep the person's notes in that folder, which breaks the signature and loses them on the next update. An install folder that is a MemoryGrid repository
// (it holds projects/00-project-registry.md) keeps the old behaviour: it is its own vault.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { vaultRoot, isMemoryGridRepo } from '../../scripts/mg-cli/lib/target-root.mjs';
import { fallbackVaultDir, defaultVaultRoot, folderTooBig } from '../../scripts/memory-core/vaults.mjs';
import { execFileSync } from 'node:child_process';

const scratch = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mg-guard-')));
const makeRepo = (root) => {
  fs.mkdirSync(path.join(root, 'projects'), { recursive: true });
  fs.writeFileSync(path.join(root, 'projects', '00-project-registry.md'), '# Registry\n');
};

test('T129 a: vaultRoot is the first vault when there is one, the install folder only when it is a repository, and otherwise a refusal; the test seam wins', () => {
  const d = scratch();
  try {
    const install = path.join(d, 'install');
    const notes = path.join(d, 'notes');
    fs.mkdirSync(install);
    fs.mkdirSync(notes);
    const none = { MG_MEMORY_VAULTS_FILE: path.join(d, 'absent.yaml') };
    assert.throws(() => vaultRoot(none, { installRoot: install }), /no vault to keep this in/, 'not a repository, no vault: refused, nothing is written into the install folder');
    assert.equal(isMemoryGridRepo(install), false);
    const file = path.join(d, 'vaults.yaml');
    fs.writeFileSync(file, `vaults:\n  - name: mine\n    path: ${JSON.stringify(notes)}\n`);
    assert.equal(vaultRoot({ MG_MEMORY_VAULTS_FILE: file }, { installRoot: install }), notes, 'a vault: its folder');
    makeRepo(install);
    assert.equal(isMemoryGridRepo(install), true);
    assert.equal(vaultRoot(none, { installRoot: install }), install, 'a repository with no vaults file: as it always was');
    fs.rmSync(path.join(install, 'projects'), { recursive: true });
    assert.equal(vaultRoot({ ...none, MG_INSTALL_ROOT_OVERRIDE: '/seam' }, { installRoot: install }), '/seam', 'the test seam wins');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('T129 b: fallbackVaultDir is the current folder, unless that folder is inside an install folder that is not a repository; MG_MEMORY_VAULT always wins', () => {
  const d = scratch();
  try {
    const install = path.join(d, 'install');
    const inside = path.join(install, 'deep', 'er');
    const outside = path.join(d, 'my-notes');
    fs.mkdirSync(inside, { recursive: true });
    fs.mkdirSync(outside);
    assert.throws(() => fallbackVaultDir({}, { installRoot: install, cwd: install }), /no vault to keep notes in/, 'the install folder itself');
    assert.throws(() => fallbackVaultDir({}, { installRoot: install, cwd: inside }), /no vault to keep notes in/, 'a folder inside it');
    assert.equal(fallbackVaultDir({}, { installRoot: install, cwd: outside }), outside, 'a folder of the person: as it was');
    assert.equal(fallbackVaultDir({}, { installRoot: install, cwd: path.join(d, 'install-notes') }), path.join(d, 'install-notes'), 'a sibling whose name only starts like the install folder is not inside it');
    assert.equal(fallbackVaultDir({ MG_MEMORY_VAULT: inside }, { installRoot: install, cwd: install }), inside, 'MG_MEMORY_VAULT names the vault, even inside the install folder');
    makeRepo(install);
    assert.equal(fallbackVaultDir({}, { installRoot: install, cwd: inside }), inside, 'an install folder that is a repository is its own vault');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('T129 c: defaultVaultRoot with read:true never refuses (the skill board and the saved reports answer "nothing yet" before a vault is set up); without it the guard of fallbackVaultDir applies', () => {
  const d = scratch();
  try {
    const env = { MG_MEMORY_VAULTS_FILE: path.join(d, 'absent.yaml') };
    assert.equal(defaultVaultRoot(env, { read: true }), path.resolve(process.cwd()), 'looking: the current folder, whatever it is');
    assert.equal(defaultVaultRoot({ ...env, MG_MEMORY_VAULT: d }, { read: true }), d);
    // The same call without `read` refuses exactly when the current folder is inside an install folder that is not a repository: in the engine's own tree (cwd = the install folder), yes; in the MemoryGrid repository, no.
    const repo = isMemoryGridRepo(path.resolve(import.meta.dirname, '..', '..'));
    // plan-exempt — a test line that stops the repository's own size from deciding the rule; the tickets pushed the repository past the size limit of a folder taken for a vault by itself.
    // The MemoryGrid repository holds its tickets as notes and can pass that limit: then the size guard refuses it, which is the guard working, not this rule.
    if (repo && folderTooBig(path.resolve(process.cwd()))) assert.throws(() => defaultVaultRoot(env), /too much to be a notes folder/);
    else if (repo) assert.equal(defaultVaultRoot(env), path.resolve(process.cwd()));
    else if (path.resolve(process.cwd()).startsWith(path.resolve(import.meta.dirname, '..', '..'))) assert.throws(() => defaultVaultRoot(env), /no vault to keep notes in/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 47, threshold T132)
const put = (root, rel, text = '# note\n') => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
const here = path.resolve(import.meta.dirname, '..', '..');

test('T132 a, b, c: a folder is too big to be a vault by itself past maxNotes notes or maxEntries files and folders; node_modules is not counted', () => {
  const d = scratch();
  try {
    for (const n of ['a', 'b', 'c']) put(d, `${n}.md`);
    assert.equal(folderTooBig(d, { maxNotes: 2, maxEntries: 1000 }), true, '3 notes, limit 2');
    assert.equal(folderTooBig(d, { maxNotes: 5, maxEntries: 1000 }), false, '3 notes, limit 5');
    assert.equal(folderTooBig(d, { maxNotes: 3, maxEntries: 1000 }), false, 'exactly the limit is still fine');
    const files = scratch();
    for (let i = 0; i < 12; i++) put(files, `sub/f${i}.txt`, 'x');
    assert.equal(folderTooBig(files, { maxNotes: 1000, maxEntries: 10 }), true, 'many files that are not notes: entries limit');
    assert.equal(folderTooBig(files, { maxNotes: 1000, maxEntries: 100 }), false);
    const skipped = scratch();
    for (let i = 0; i < 20; i++) put(skipped, `node_modules/pkg/n${i}.md`);
    put(skipped, 'real.md');
    assert.equal(folderTooBig(skipped, { maxNotes: 2, maxEntries: 5 }), false, 'what the indexer skips is not counted, neither as notes nor as entries');
    fs.rmSync(files, { recursive: true, force: true });
    fs.rmSync(skipped, { recursive: true, force: true });
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('T132 d: fallbackVaultDir refuses a folder that is too big and says how to name the vault; MG_MEMORY_VAULT is never counted, not even walked', () => {
  const d = scratch();
  try {
    for (const n of ['a', 'b', 'c']) put(d, `${n}.md`);
    const limits = { maxNotes: 2, maxEntries: 1000 };
    assert.throws(() => fallbackVaultDir({}, { installRoot: here, cwd: d, limits }), /not used as a vault by itself.*more than 2 notes.*MG_MEMORY_VAULT.*mg memory init/s);
    assert.equal(fallbackVaultDir({}, { installRoot: here, cwd: d, limits: { maxNotes: 5, maxEntries: 1000 } }), d, 'small enough: as it was');
    const named = path.join(d, 'does-not-exist');
    assert.equal(fallbackVaultDir({ MG_MEMORY_VAULT: named }, { installRoot: here, cwd: d, limits }), named, 'named on purpose: returned without looking');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('T132 e: in a git repository the notes are counted the way the indexer lists them, so what .gitignore hides does not count', () => {
  const d = scratch();
  try {
    execFileSync('git', ['init', '-q'], { cwd: d });
    put(d, '.gitignore', '.venv/\n');
    for (let i = 0; i < 10; i++) put(d, `.venv/lib/n${i}.md`);
    put(d, 'one.md');
    put(d, 'two.md');
    assert.equal(folderTooBig(d, { maxNotes: 3, maxEntries: 1000 }), false, '2 listed notes (the ignored ones are not listed), limit 3');
    assert.equal(folderTooBig(d, { maxNotes: 1, maxEntries: 1000 }), true);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
