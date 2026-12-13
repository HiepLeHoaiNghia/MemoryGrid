// plan: plans/261115-memory-core-contract-and-tier0/plan.md (Phase 1, approved: APPROVE: build 261115-memory-core-contract-and-tier0)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadDataset, gradeOf, allGrades, isAnswerable } from '../lib/dataset.mjs';

const tmp = (name, body) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-eval-ds-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, body);
  return file;
};

test('judged questions carry graded relevance and score by exact path', () => {
  const file = tmp('q.jsonl', `${JSON.stringify({ id: 'q1', text: 'a?', relevant: [{ path: 'docs/a.md', grade: 3 }, { path: 'docs/b.md' }] })}\n`);
  const [q] = loadDataset(file);
  assert.equal(gradeOf(q, 'docs/a.md'), 3);
  assert.equal(gradeOf(q, 'docs/b.md'), 1, 'a missing grade counts as 1');
  assert.equal(gradeOf(q, 'docs/c.md'), 0);
  assert.deepEqual(allGrades(q, []).sort(), [1, 3]);
});

test('legacy questions match any path containing a gold substring', () => {
  const file = tmp('q.json', JSON.stringify([{ id: 'q1', text: 'a?', gold: ['fork-disabled'] }]));
  const [q] = loadDataset(file);
  assert.equal(gradeOf(q, 'knowledge/problems/github-sync-fork-disabled.md'), 1);
  assert.equal(gradeOf(q, 'knowledge/other.md'), 0);
  assert.equal(isAnswerable(q, ['knowledge/problems/github-sync-fork-disabled.md']), true);
  assert.equal(isAnswerable(q, ['knowledge/other.md']), false);
});

test('a duplicate id is rejected', () => {
  const rows = [{ id: 'q1', text: 'a', gold: ['x'] }, { id: 'q1', text: 'b', gold: ['y'] }];
  assert.throws(() => loadDataset(tmp('dup.json', JSON.stringify(rows))), /duplicate question id q1/);
});

test('a question without relevance information is rejected, not silently scored as a miss', () => {
  assert.throws(() => loadDataset(tmp('bad.json', JSON.stringify([{ id: 'q1', text: 'a' }]))), /neither relevant nor gold/);
});

test('a row without an id or text is rejected', () => {
  assert.throws(() => loadDataset(tmp('bad2.json', JSON.stringify([{ text: 'a', gold: ['x'] }]))), /without id\/text/);
});
