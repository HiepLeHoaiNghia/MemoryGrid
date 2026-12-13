#!/usr/bin/env node
// plan-exempt — plans/ms-261203-brain-presets/plan.md (a quick read-only view, asked for by the owner on 2026-12-03, before the screen of Phase 5): one HTML page of the features.
//   node scripts/brain/view.mjs [--root=<dir>] [--out=<file>] [--open]
// It reads the declarations (feature.yaml and brain-preset.yaml) and writes ONE self-contained file: no network, no outside script, no style from elsewhere. It changes nothing in the repository.
// The real screen (Phase 5) reads and writes through the local API; this page only shows what the files say, so the owner can see the table before the screen is built.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanFeatures, scanPresets } from './registry.mjs';
import { resolveBrain } from './resolver.mjs';
import { isMainModule } from '../memory-core/is-main.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const LABELS = { everyone: 'mọi người', developer: 'lập trình viên', researcher: 'nghiên cứu', writer: 'viết lách', designer: 'thiết kế', manager: 'quản lý', owner: 'chủ repo', personal: 'cá nhân' };
const STATUS = { draft: 'nháp', measuring: 'đang đo', stable: 'ổn định', retired: 'đã ngừng' };

/** The rows of the table: one per feature, with the presets that hold it. */
export function rowsOf({ features, presets }) {
  const holders = new Map(features.map((f) => [f.id, []]));
  for (const preset of presets) {
    const brain = resolveBrain({ features, presets, loaded: [preset.id] });
    if (!brain.ok) continue;
    for (const id of brain.order) if (holders.has(id) && !features.find((f) => f.id === id && f.scope === 'core')) holders.get(id).push(preset.id);
  }
  return features.map((f) => ({ id: f.id, name: f.name, name_en: f.name_en, plain: f.plain, plain_en: f.plain_en, jobs: f.jobs, jobs_en: f.jobs_en, audience: f.audience, layer: f.layer, scope: f.scope, status: f.status, implementation: f.implementation, unmanaged: Boolean(f.unmanaged), presets: holders.get(f.id) })); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, 52b2): the English of the name, the sentence and the jobs go with the row; an absent one is left out of the JSON
}

/** The whole page as one string. `generatedAt` and `source` are shown in the header. */
export function renderPage({ features, presets, generatedAt, source }) {
  const rows = rowsOf({ features, presets });
  const audiences = [...new Set(rows.flatMap((r) => r.audience))].sort();
  const presetIds = presets.map((p) => p.id);
  const count = (fn) => rows.filter(fn).length;
  const option = (value, label) => `<option value="${esc(value)}">${esc(label)}</option>`;
  const tr = (r) => `<tr data-audience="${esc(r.audience.join(' '))}" data-presets="${esc(r.presets.join(' '))}" data-status="${esc(r.status)}" data-layer="${esc(r.layer)}" data-text="${esc([r.id, r.name, r.plain, ...r.jobs].join(' ').toLowerCase())}">`
    + `<td><strong>${esc(r.name)}</strong><div class="id">${esc(r.id)}${r.implementation === 'rust' ? ' · rust' : ''}${r.unmanaged ? ' · chưa khai báo' : ''}</div></td>`
    + `<td>${esc(r.plain)}</td>`
    + `<td>${r.jobs.length ? `<ul>${r.jobs.map((j) => `<li>${esc(j)}</li>`).join('')}</ul>` : '<span class="none">chưa có</span>'}</td>`
    + `<td>${r.audience.map((a) => `<span class="chip">${esc(LABELS[a] || a)}</span>`).join(' ')}</td>`
    + `<td><span class="tag ${esc(r.layer)}">${esc(r.layer === 'core' ? 'lõi' : 'thêm')}</span></td>`
    + `<td><span class="tag s-${esc(r.status)}">${esc(STATUS[r.status] || r.status)}</span></td>`
    + `<td>${r.layer === 'core' ? '<span class="chip core">luôn bật</span>' : r.presets.length ? r.presets.map((p) => `<span class="chip">${esc(p)}</span>`).join(' ') : '<span class="none">không preset nào</span>'}</td></tr>`;
  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Chức năng của bộ não (bản xem nhanh, chỉ đọc)</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--fg:#1b1f24;--muted:#57606a;--line:#d0d7de;--soft:#f6f8fa;--accent:#0969da;--ok:#1a7f37;--warn:#9a6700;--bad:#cf222e}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#e6edf3;--muted:#8b949e;--line:#30363d;--soft:#161b22;--accent:#58a6ff;--ok:#3fb950;--warn:#d29922;--bad:#f85149}}
body{margin:0;font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--fg)}
header{padding:16px 20px;border-bottom:1px solid var(--line)}h1{margin:0 0 4px;font-size:18px}.sub{color:var(--muted)}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 20px;background:var(--soft);border-bottom:1px solid var(--line);position:sticky;top:0}
input,select{font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg)}input{min-width:260px}
.count{margin-left:auto;color:var(--muted)}main{padding:0 20px 40px;overflow-x:auto}
table{border-collapse:collapse;width:100%;min-width:1000px}th,td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid var(--line)}
th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
td ul{margin:0;padding-left:16px}.id{color:var(--muted);font:12px ui-monospace,monospace}.none{color:var(--muted);font-style:italic}
.chip{display:inline-block;padding:1px 7px;margin:1px 2px 1px 0;border:1px solid var(--line);border-radius:10px;font-size:12px;background:var(--soft)}.chip.core{border-color:var(--ok);color:var(--ok)}
.tag{display:inline-block;padding:1px 8px;border-radius:4px;font-size:12px;border:1px solid var(--line)}.tag.core{border-color:var(--ok);color:var(--ok)}.s-retired{border-color:var(--bad);color:var(--bad);text-decoration:line-through}.s-draft{color:var(--warn);border-color:var(--warn)}.s-stable{color:var(--ok);border-color:var(--ok)}
tr.hide{display:none}.note{padding:10px 20px;color:var(--muted);border-bottom:1px solid var(--line)}
</style></head><body>
<header><h1>Chức năng của bộ não</h1><div class="sub">${esc(rows.length)} chức năng · ${esc(presets.length)} preset · bản xem nhanh chỉ đọc, sinh ngày ${esc(generatedAt)} từ ${esc(source)}</div></header>
<div class="note">Đây là điều các tệp <code>feature.yaml</code> và <code>brain-preset.yaml</code> đang nói. Mô tả do agent viết từ tài liệu, chưa ai đọc hết; "nháp" nghĩa là chưa đo; "đã ngừng" là điều tài liệu tự nói. Muốn sửa, sửa tệp rồi sinh lại trang. Màn hình thật (đọc và ghi qua API) ở Phase 5.</div>
<div class="bar">
<input id="q" type="search" placeholder="Tìm theo tên, mô tả hoặc việc muốn làm" aria-label="Tìm">
<select id="aud" aria-label="Lĩnh vực"><option value="">Mọi lĩnh vực</option>${audiences.map((a) => option(a, LABELS[a] || a)).join('')}</select>
<select id="pre" aria-label="Preset"><option value="">Mọi preset</option>${presetIds.map((p) => option(p, p)).join('')}</select>
<select id="lay" aria-label="Lớp"><option value="">Lõi và thêm</option>${option('core', 'Chỉ lõi')}${option('extra', 'Chỉ thêm')}</select>
<select id="sta" aria-label="Trạng thái"><option value="">Mọi trạng thái</option>${Object.entries(STATUS).map(([v, l]) => option(v, l)).join('')}</select>
<span class="count" id="count">${rows.length} dòng</span>
</div>
<main><table><thead><tr><th>Chức năng</th><th>Làm gì</th><th>Việc người dùng muốn làm</th><th>Lĩnh vực</th><th>Lớp</th><th>Trạng thái</th><th>Nằm trong preset</th></tr></thead>
<tbody id="rows">
${rows.map(tr).join('\n')}
</tbody></table>
<p class="sub">Lõi: ${count((r) => r.layer === 'core')} · thêm: ${count((r) => r.layer !== 'core')} · đã ngừng: ${count((r) => r.status === 'retired')} · chưa có việc muốn làm: ${count((r) => r.jobs.length === 0)}</p></main>
<script>
(() => {
  const q = document.getElementById('q'), aud = document.getElementById('aud'), pre = document.getElementById('pre'), lay = document.getElementById('lay'), sta = document.getElementById('sta');
  const rows = [...document.querySelectorAll('#rows tr')];
  const apply = () => {
    const text = q.value.trim().toLowerCase();
    let shown = 0;
    for (const row of rows) {
      const d = row.dataset;
      const ok = (!text || d.text.includes(text))
        && (!aud.value || d.audience.split(' ').includes(aud.value))
        && (!pre.value || d.presets.split(' ').includes(pre.value) || d.layer === 'core')
        && (!lay.value || d.layer === lay.value)
        && (!sta.value || d.status === sta.value);
      row.classList.toggle('hide', !ok);
      if (ok) shown += 1;
    }
    document.getElementById('count').textContent = shown + ' dòng';
  };
  for (const el of [q, aud, pre, lay, sta]) el.addEventListener('input', apply);
})();
</script>
</body></html>
`;
}

export function buildView(root) {
  const scanned = scanFeatures({ roots: [{ dir: root, kind: 'repo' }] });
  const presets = scanPresets({ roots: [path.join(root, 'scripts', 'brain', 'presets')] });
  return { page: renderPage({ features: scanned.features, presets: presets.presets, generatedAt: new Date().toISOString().slice(0, 10), source: path.basename(root) }), problems: [...scanned.problems, ...presets.problems], features: scanned.features.length };
}

if (isMainModule(import.meta.url, process.argv[1])) {
  const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const root = path.resolve(arg('root') || path.resolve(HERE, '..', '..'));
  const out = path.resolve(arg('out') || path.join(os.tmpdir(), 'mg-brain-view.html'));
  const { page, problems, features } = buildView(root);
  fs.writeFileSync(out, page);
  console.log(`${features} features -> ${out} (${Math.round(page.length / 1024)} KB)${problems.length ? `; ${problems.length} declaration(s) were refused and are missing` : ''}`);
  if (process.argv.includes('--open')) execFileSync('open', [out]);
}
