// plan-exempt — plans/261217-issue-14-symlinked-skill/plan.md (Phase 1, T1 and T2). living-docs-exempt — test of the note read of scripts/memory-core/tier0/index.mjs.
//
// Issue 14 of the public repository: a skill folder the owner linked into <vault>/skills-learned is listed, but its SKILL.md read as not found because the real file is outside the vault.
// The read now accepts exactly that file; every other way out of the vault stays closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackend } from '../tier0/index.mjs';
import { callTool } from '../mcp-server.mjs';

const SKILL = '---\nname: linked\ndescription: "A skill kept outside the vault. Use when testing."\n---\n# linked\n\nSteps of the linked skill.\n';
const OUTSIDE_NOTE = '# Outside\n\nA file that is not part of the vault.\n';

async function world() {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-linked-'));
  const vault = path.join(tmp, 'vault');
  const shared = path.join(tmp, 'shared');
  fs.mkdirSync(path.join(vault, 'skills-learned'), { recursive: true });
  fs.mkdirSync(path.join(vault, 'notes'), { recursive: true });
  fs.mkdirSync(path.join(shared, 'linked'), { recursive: true });
  fs.mkdirSync(path.join(shared, 'sneaky'), { recursive: true });
  fs.writeFileSync(path.join(shared, 'linked', 'SKILL.md'), SKILL);
  fs.writeFileSync(path.join(shared, 'linked', 'other.md'), OUTSIDE_NOTE);
  fs.writeFileSync(path.join(shared, 'outside.md'), OUTSIDE_NOTE);
  fs.symlinkSync(path.join(shared, 'linked'), path.join(vault, 'skills-learned', 'linked')); // the owner linked a skill folder
  fs.symlinkSync(path.join(shared, 'outside.md'), path.join(vault, 'notes', 'leak.md')); // a note file linked from outside
  fs.symlinkSync(path.join(shared, 'outside.md'), path.join(shared, 'sneaky', 'SKILL.md')); // a skill folder whose SKILL.md leads somewhere else
  fs.symlinkSync(path.join(shared, 'sneaky'), path.join(vault, 'skills-learned', 'sneaky'));
  fs.symlinkSync(path.join(shared, 'linked'), path.join(vault, 'notes', 'linked')); // a linked folder that is not under skills-learned
  const backend = createBackend({ vaultRoot: vault, dataDir: path.join(tmp, 'data') });
  await backend.reindex({ full: true });
  return { backend, done: async () => { await backend.close(); fs.rmSync(tmp, { recursive: true, force: true }); } };
}
const get = async (backend, p) => {
  const r = await callTool(backend, 'memory_get', { path: p });
  return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text);
};

test('T1 a skill folder linked into skills-learned is read: its SKILL.md comes back whole', async () => {
  const w = await world();
  try {
    const r = await get(w.backend, 'skills-learned/linked/SKILL.md');
    assert.ok(r && r.content === SKILL, `the text of the linked SKILL.md, got ${JSON.stringify(r)?.slice(0, 120)}`);
  } finally { await w.done(); }
});

test('T2 every other way out of the vault stays closed', async () => {
  const w = await world();
  try {
    assert.equal(await get(w.backend, 'notes/leak.md'), null, 'a note file linked from outside');
    assert.equal(await get(w.backend, 'skills-learned/linked/other.md'), null, 'another file of the linked skill folder');
    assert.equal(await get(w.backend, 'skills-learned/sneaky/SKILL.md'), null, 'a SKILL.md that itself links out of its folder');
    assert.equal(await get(w.backend, 'notes/linked/SKILL.md'), null, 'a linked folder that is not under skills-learned');
  } finally { await w.done(); }
});
