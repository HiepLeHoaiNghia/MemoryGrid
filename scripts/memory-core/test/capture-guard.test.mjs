// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C3): the 8 cases fixed in reports/threshold-similar.md, run before any tuning.
// living-docs-exempt — test of scripts/memory-core/capture-guard.mjs, no docs/features doc tracks it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackend } from '../tier0/index.mjs';
import { callTool } from '../mcp-server.mjs';
import { checkBeforeCapture, overlapOf, captureBody, SIMILAR_MIN_OVERLAP } from '../capture-guard.mjs';

// The existing note of each case, and the text about to be saved. Written in threshold-similar.md before this test existed.
const CASES = [
  { id: 'P1', similar: true, note: 'Hạn mức nạp ví điện tử là 5 triệu mỗi ngày, áp dụng cho tài khoản đã xác minh.', text: 'Hạn mức nạp ví điện tử là 5 triệu mỗi ngày, áp dụng cho tài khoản đã xác minh, từ tháng 12.' },
  { id: 'P2', similar: true, note: 'Deploy window is Friday night for project Zenith.', text: 'Deploy window moved to Saturday night for project Zenith.' },
  { id: 'P3', similar: true, note: 'Node needs version 22.16 because older builds lack FTS5 in sqlite.', text: 'Older Node builds lack FTS5, so the engine needs Node 22.16 or newer.' },
  { id: 'P4', similar: true, note: 'Cổng rò rỉ báo sạch khi danh sách tên cấm rỗng.', text: 'Cổng rò rỉ báo sạch khi danh sách tên cấm rỗng, đã đo ngày 2026-12-01.' },
  { id: 'N1', similar: false, note: 'Hạn mức nạp ví điện tử là 5 triệu mỗi ngày, áp dụng cho tài khoản đã xác minh.', text: 'Deploy window is Friday night for the zebra service.' },
  { id: 'N2', similar: false, note: 'Node needs 22.16 for FTS5.', text: 'Node 24 runs the engine tests in nineteen seconds.' },
  { id: 'N3', similar: false, note: 'Hạn mức nạp ví điện tử là 5 triệu mỗi ngày.', text: 'Cách cài đặt máy chủ và cấu hình tường lửa.' },
  { id: 'N4', similar: false, note: 'ok ok ok ok ok ok', text: 'ok' },
];

async function vault(files) {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-guard-'));
  const root = path.join(tmp, 'vault');
  fs.mkdirSync(root);
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  const backend = createBackend({ vaultRoot: root, dataDir: path.join(tmp, 'data') });
  await backend.reindex({ full: true });
  return { backend, root, done: async () => { await backend.close(); fs.rmSync(tmp, { recursive: true, force: true }); } };
}
const capture = async (backend, args) => {
  const r = await callTool(backend, 'memory_capture', args);
  assert.ok(!r.isError, r.content?.[0]?.text);
  return JSON.parse(r.content[0].text);
};
const capturesIn = (root) => (fs.existsSync(path.join(root, 'captures')) ? fs.readdirSync(path.join(root, 'captures')) : []);

for (const c of CASES) {
  test(`${c.id}: ${c.similar ? 'a note that already says it is listed' : 'an unrelated note is not listed'}`, async () => {
    const v = await vault({ [`notes/${c.id}.md`]: `# Note\n\n${c.note}\n`, 'notes/noise.md': '# Other\n\nQuarterly planning for the observability team and its dashboards.\n' });
    try {
      const g = await checkBeforeCapture(v.backend, c.text);
      const listed = g.similar.some((s) => s.path === `notes/${c.id}.md`);
      assert.equal(listed, c.similar, `${c.id}: overlap ${overlapOf(c.text, c.note).toFixed(2)} (threshold ${SIMILAR_MIN_OVERLAP}), got ${JSON.stringify(g.similar)}`);
      assert.equal(g.existing, null, 'a note the user wrote is similar, never "existing": only an identical capture is');
    } finally { await v.done(); }
  });
}

test('the same text twice, however it is spaced or cased, makes one file; the second answer names the first', async () => {
  const v = await vault({ 'notes/a.md': '# A\n\nUnrelated planning text about dashboards.\n' });
  try {
    const first = await capture(v.backend, { text: 'The deploy window for project Zenith is Friday night.', source: 'chat:1' });
    assert.deepEqual([first.saved, first.existing], [true, false]);
    const second = await capture(v.backend, { text: '  the deploy WINDOW for project zenith\n is   friday night.  ', source: 'chat:2' });
    assert.deepEqual([second.saved, second.existing, second.path], [false, true, first.path]);
    assert.equal(capturesIn(v.root).length, 1, 'one file, not two');
    const other = await capture(v.backend, { text: 'The rollback plan for project Zenith needs a database snapshot first.' });
    assert.equal(other.saved, true, 'a different text is saved');
    assert.equal(capturesIn(v.root).length, 2);
  } finally { await v.done(); }
});

test('a title becomes the first line and part of the file name, and a titled capture still matches its untitled twin', async () => {
  const v = await vault({});
  try {
    const t = await capture(v.backend, { text: 'Older Node builds lack FTS5, so the engine needs Node 22.16 or newer.', title: 'Node minimum is 22.16' });
    assert.match(t.path, /^captures\/\d{4}-\d{2}-\d{2}-node-minimum-is-22-16-[0-9a-f]{12}\.md$/);
    const body = fs.readFileSync(path.join(v.root, t.path), 'utf8');
    assert.match(body, /\ntitle: "Node minimum is 22\.16"\n/);
    assert.match(body, /\n# Node minimum is 22\.16\n\nOlder Node builds lack FTS5/);
    assert.equal(captureBody(body), 'older node builds lack fts5, so the engine needs node 22.16 or newer.');
    const again = await capture(v.backend, { text: 'Older Node builds lack FTS5, so the engine needs Node 22.16 or newer.' });
    assert.deepEqual([again.saved, again.existing, again.path], [false, true, t.path]);
    assert.equal(capturesIn(v.root).length, 1);
    const r = await callTool(v.backend, 'memory_capture', { text: 'Another text with enough words to be saved.', title: 'line one\nline two' });
    assert.equal(r.isError, true, 'a title is one line');
  } finally { await v.done(); }
});

test('a near match is listed and the write still happens: the guard informs, it does not block', async () => {
  const v = await vault({ 'knowledge/wallet.md': '# Wallet\n\nHạn mức nạp ví điện tử là 5 triệu mỗi ngày, áp dụng cho tài khoản đã xác minh.\n' });
  try {
    const r = await capture(v.backend, { text: 'Hạn mức nạp ví điện tử là 5 triệu mỗi ngày, áp dụng cho tài khoản đã xác minh, từ tháng 12.' });
    assert.equal(r.saved, true);
    assert.ok(r.path.startsWith('captures/'));
    assert.deepEqual(r.similar.map((s) => s.path), ['knowledge/wallet.md']);
    assert.ok(r.similar[0].overlap >= SIMILAR_MIN_OVERLAP && r.similar[0].overlap <= 1);
  } finally { await v.done(); }
});

test('a text under four words is not judged, and a search that fails does not stop the save', async () => {
  const v = await vault({ 'notes/a.md': 'ok ok ok ok\n' });
  try {
    assert.deepEqual(await checkBeforeCapture(v.backend, 'ok'), { existing: null, similar: [] });
    const broken = { search: async () => { throw new Error('index is down'); }, get: async () => null };
    assert.deepEqual(await checkBeforeCapture(broken, 'This text has plenty of words to be searched for.'), { existing: null, similar: [] });
  } finally { await v.done(); }
});

test('the backend contract is unchanged: capturing twice through the backend still keeps two notes', async () => {
  const v = await vault({});
  try {
    const a = await v.backend.capture('The same words twice for the contract case.');
    const b = await v.backend.capture('The same words twice for the contract case.');
    assert.notEqual(a.path, b.path);
    assert.equal(capturesIn(v.root).length, 2);
  } finally { await v.done(); }
});
