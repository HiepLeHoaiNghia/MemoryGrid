// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3). living-docs-exempt — test of benchmark tooling.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkRow, overlap } from '../benchmark/check-questions.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq-'));
fs.mkdirSync(path.join(dir, 'a'));
fs.writeFileSync(path.join(dir, 'a', 'pod.md'), '---\ntitle: Pods\n---\nA Pod is the smallest deployable unit of computing that you can create and manage in Kubernetes.\n\nEvery  Pod gets its own IP address.');
const row = (o) => ({ id: 'q1', path: 'a/pod.md', q: 'What is the smallest unit that can be deployed?', q_para: 'Which object is the least thing a cluster runs on its own?', quote: 'A Pod is the smallest deployable unit of computing that you can create and manage in Kubernetes.', ...o });

test('a verbatim quote and a reworded paraphrase pass; whitespace differences in the page do not matter', () => {
  assert.deepEqual(checkRow(row({}), dir), []);
  assert.deepEqual(checkRow(row({ quote: 'Every Pod gets its own IP address. Every Pod gets' }), dir).filter((e) => /verbatim/.test(e)), ['quote is not a verbatim part of the page']);
  assert.deepEqual(checkRow(row({ quote: 'Every Pod gets its own IP address.' }), dir).filter((e) => /verbatim/.test(e)), [], 'the page has two spaces there');
});

test('a quote that is not in the page, a paraphrase that reuses the words, and a path out of the corpus are each refused', () => {
  assert.match(checkRow(row({ quote: 'A Pod is the smallest deployable unit of computing that you can run on any cloud provider.' }), dir).join(), /verbatim/);
  const same = row({ q_para: 'What is the smallest deployable unit that can be created?' });
  assert.ok(overlap(same.q, same.q_para) > 0.34);
  assert.match(checkRow(same, dir).join(), /shares too many words/);
  assert.match(checkRow(row({ path: '../../etc/hosts' }), dir).join(), /leaves the corpus|no such page/);
});

test('an unanswerable question needs no page, but still needs a real paraphrase', () => {
  assert.deepEqual(checkRow({ id: 'u1', unanswerable: true, q: 'How do I rotate the kubelet client certificate by hand?', q_para: 'What are the manual steps for renewing a node agent credential?' }, dir), []);
  assert.match(checkRow({ id: 'u2', unanswerable: true, q: 'No question mark here', q_para: 'x?' }, dir).join(), /ends with/);
});
