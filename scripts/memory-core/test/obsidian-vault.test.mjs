// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 5, threshold (5)). living-docs-exempt — test of scripts/memory-core.
//
// An Obsidian vault is a folder of markdown with its own housekeeping inside: `.obsidian/` (settings, and the README and CHANGELOG of every community plugin) and `.trash/` (notes
// deleted in the app). Measured 2026-12-12: a plugin README ranked fourth for a query about billing, and `![[diagram.png]]` was reported as a broken link although the image was there.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createBackend } from '../tier0/index.mjs';
import { walk, readNotes, linksOf } from '../hygiene.mjs';

function put(root, rel, text) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
}

function makeVault({ git = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'obsidian-'));
  put(root, '.obsidian/app.json', '{"theme":"obsidian"}');
  put(root, '.obsidian/plugins/dataview/README.md', '# Dataview\n\nA plugin README that Obsidian keeps inside the vault: queries, tables and fields, billing and postgres and deploy words so that a search has something to match.\n');
  put(root, '.obsidian/plugins/dataview/CHANGELOG.md', '# Changelog\n\nFixed billing tables in the dataview query engine.\n');
  put(root, '.trash/Old billing idea.md', '# Old billing idea\n\nA note deleted in the app that still talks about billing and postgres.\n');
  put(root, 'Billing database.md', '---\ntags: [infra, billing]\naliases: [Billing DB]\n---\n# Billing database\n\nThe billing service stores its data in PostgreSQL, see [[Deploy window]] and [[Deploy window|when we deploy]].\n\n> [!note] Decision\n> We chose PostgreSQL in March. See also [[Projects/Orders#Storage]] and ![[diagram.png]] and ![[Board.canvas]].\n');
  put(root, 'Deploy window.md', '# Deploy window\n\nDeploys of the orders service happen on Tuesday mornings. Related: [[Billing database]], [[Missing note]] and ![[missing.png]].\n');
  put(root, 'Projects/Orders.md', '# Orders\n\n## Storage\n\nOrders keep their data in MySQL for now.\n');
  put(root, 'Daily/2026-12-12.md', '# 2026-12-12\n\nTalked to An about the PostgreSQL migration. [[Billing database]]\n');
  put(root, 'attachments/diagram.png', 'PNG');
  put(root, 'Board.canvas', '{"nodes":[]}');
  if (git) {
    for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'vault']]) execFileSync('git', ['-C', root, ...args], { stdio: 'ignore' });
  }
  return root;
}

async function searchPaths(root, query) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'obsidian-idx-'));
  const backend = createBackend({ vaultRoot: root, dataDir });
  try {
    await backend.reindex({ full: true });
    return (await backend.search(query, { limit: 20 })).map((r) => r.path);
  } finally {
    await backend.close?.();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

for (const git of [false, true]) {
  test(`search never returns a note of .obsidian/ or .trash/, and still finds the real notes (${git ? 'a vault under git, the settings tracked' : 'a plain folder'})`, async () => {
    const root = makeVault({ git });
    try {
      for (const query of ['which database does billing use', 'dataview plugin queries tables fields', 'old billing idea postgres']) {
        const got = await searchPaths(root, query);
        assert.deepEqual(got.filter((p) => p.startsWith('.obsidian/') || p.startsWith('.trash/')), [], `${query}: ${got.join(', ')}`);
      }
      assert.ok((await searchPaths(root, 'which database does billing use')).includes('Billing database.md'));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
}

test('a link to an existing attachment or canvas is not broken; a link to a missing note or a missing attachment still is; alias, heading and path forms resolve', () => {
  const root = makeVault();
  try {
    const files = walk(root, []);
    assert.ok(!files.some((f) => f.rel.startsWith('.obsidian/') || f.rel.startsWith('.trash/')), 'the walk of the notes skips hidden folders');
    const { bodies } = readNotes(files);
    const links = linksOf(files, root, bodies);
    const targetOf = (link) => links.find((l) => l.link === link)?.target;
    assert.equal(targetOf('[[diagram.png]]'), 'attachments/diagram.png', 'an image in the vault is found by its file name');
    assert.equal(targetOf('[[Board.canvas]]'), 'Board.canvas');
    assert.equal(targetOf('[[Deploy window|when we deploy]]'), 'Deploy window.md');
    assert.equal(targetOf('[[Projects/Orders#Storage]]'), 'Projects/Orders.md');
    assert.equal(targetOf('[[Billing database]]'), 'Billing database.md');
    assert.equal(targetOf('[[Missing note]]'), null, 'a note that does not exist is still reported');
    assert.equal(targetOf('[[missing.png]]'), null, 'an attachment that does not exist is still reported');
    assert.deepEqual(links.filter((l) => l.target === null).map((l) => l.link).sort(), ['[[Missing note]]', '[[missing.png]]']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
