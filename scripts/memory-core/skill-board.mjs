// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 11b, threshold T17). living-docs-exempt — see the plan.
//
// `mg skill board`: the skill health table, measured the way the private repository's leaderboard measures it (scripts/eval/skill-leaderboard.mjs) so that both apps show the same
// columns with the same meaning:
//   - usage: total calls, success rate and last use, counted from a log of one JSON line per skill use ({skill, status: 'ok'|'fail', timestamp, error?}), like logs/skills-telemetry.jsonl;
//   - eval score: the with-skill pass rate x 10; delta: with-skill rate minus without-skill rate; "worse than bare": cases the bare model passed and the skill made fail;
//   - health: Degraded / Poor (<7) / High Error (<75%) / Moderate (<9) / Warning (<95%) / Good / Untested, in that order, and a Good row whose report is older than the skill text drops to Warning (Stale Eval).
// Difference from the private score, said once here and in the UI: the engine asks each case ONCE per mode (a count out of N, "pass@1"), the private harness repeats runs and reports pass^k.
import fs from 'node:fs';
import path from 'node:path';
import { bundledSkills, learnedSkills, installedSkills } from './skills.mjs';
import { reportsDir, skillHashOf } from './skill-eval.mjs';
import { usageLogFile } from './skill-usage.mjs';

const MTIME_TOLERANCE_MS = 2000;
const ENGINE_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');

export { usageLogFile };

/** The usage log as a count per skill. Lines that do not parse are counted in `skipped`, never silently dropped. */
export function readUsage(file) {
  const usage = {};
  let skipped = 0;
  if (!fs.existsSync(file)) return { usage, skipped };
  for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    let e;
    try { e = JSON.parse(line); } catch { skipped += 1; continue; }
    if (!e || typeof e.skill !== 'string' || !e.skill || Number.isNaN(Date.parse(e.timestamp))) { skipped += 1; continue; }
    const u = usage[e.skill] ?? (usage[e.skill] = { totalRuns: 0, successRuns: 0, failRuns: 0, lastUsed: e.timestamp, lastStatus: e.status, recentErrors: [] });
    u.totalRuns += 1;
    if (e.status === 'ok') u.successRuns += 1;
    else {
      u.failRuns += 1;
      if (e.error) u.recentErrors.push(String(e.error).slice(0, 200));
    }
    if (Date.parse(e.timestamp) > Date.parse(u.lastUsed)) { u.lastUsed = e.timestamp; u.lastStatus = e.status; }
  }
  return { usage, skipped };
}

/** The newest saved report of each skill, whole (the board needs the per-case rows), with its file's modified time. */
export function latestReports(vault) {
  const dir = vault && reportsDir(vault);
  const out = {};
  if (!dir || !fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    let r;
    try { r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    if (!r || typeof r.skill !== 'string' || !r.totals) continue;
    if (!out[r.skill] || String(r.date) > String(out[r.skill].report.date)) out[r.skill] = { report: r, mtimeMs: fs.statSync(path.join(dir, f)).mtimeMs };
  }
  return out;
}

/** What a report says, in the board's terms. `null` when it cannot give a score (an aborted run, calls that failed, cases never reached). */
export function evalInfo(report) {
  const t = report.totals;
  const bad = report.aborted || t.with.errors || t.without.errors || t.with.skipped || t.without.skipped || !t.with.total;
  if (bad) return { score: null, delta: null, worse: [], incomplete: report.aborted ?? `${t.with.errors + t.without.errors} calls failed and ${t.with.skipped + t.without.skipped} were never made` };
  const withRate = t.with.passed / t.with.total;
  const withoutRate = t.without.passed / t.without.total;
  const worse = report.results.filter((r) => r.without?.pass && r.with && !r.with.pass).map((r) => r.id);
  const failing = report.results.filter((r) => r.with && !r.with.pass).slice(0, 3).map((r) => `Lần chạy task "${r.id}" rớt ở tiêu chí: ${(r.with.failed ?? []).join(', ')}`);
  return { score: withRate * 10, delta: withRate - withoutRate, worse, failing, incomplete: null };
}

/** The private rules, in the private order. `stale` is the list of reasons the report is older than the skill ([] when current). */
export function healthOf({ info, usage, stale = [], hasCases = false, skill }) {
  const issues = [];
  const suggestions = [];
  const hasEval = info?.score != null;
  const hasRuns = (usage?.totalRuns ?? 0) > 0;
  const successRate = hasRuns ? (usage.successRuns / usage.totalRuns) * 100 : null;
  const evalHow = hasCases ? `Đo bằng mô hình của bạn: thẻ "Đo bằng mô hình" của app, hoặc mg skill eval ${skill} --provider=… --model=… --yes` : 'Skill này chưa có ca đo (cases.jsonl) nên chưa đo được';
  if (info?.incomplete) issues.push(`Lần đo gần nhất không cho điểm: ${info.incomplete}`);
  for (const f of info?.failing ?? []) issues.push(f);
  let health;
  if (!hasEval && !hasRuns) {
    health = '⚪ Untested';
    issues.push('Kỹ năng chưa từng chạy thực tế và chưa có kết quả đánh giá (eval)');
    suggestions.push(evalHow);
  } else if (info?.worse?.length > 0) {
    health = '🔴 Degraded';
    issues.push(`Kém hơn model trần ở ${info.worse.length} bài test (Worse than bare): ${info.worse.join(', ')}`);
    suggestions.push('Kỹ năng đang làm hỏng những ca mà model trần làm đúng; sửa SKILL.md ở các ca đó rồi đo lại');
  } else if (hasEval && info.score < 7) {
    health = '🔴 Poor';
    issues.push(`Điểm Eval (${info.score.toFixed(1)}/10) dưới ngưỡng chấp nhận 7.0`);
    suggestions.push('Bổ sung quy tắc bắt buộc và ví dụ minh họa vào SKILL.md rồi đo lại');
  } else if (hasRuns && successRate < 75) {
    health = '🔴 High Error';
    issues.push(`Tỷ lệ thất bại cao: chỉ đạt ${successRate.toFixed(0)}% (${usage.failRuns} lần lỗi)`);
    suggestions.push('Xem lỗi chi tiết trong nhật ký dùng kỹ năng (skill-usage.jsonl)');
  } else if (hasEval && info.score < 9) {
    health = '🟡 Moderate';
    suggestions.push('Bổ sung ví dụ minh họa cụ thể vào SKILL.md để các ca còn rớt đạt');
  } else if (hasRuns && successRate < 95) {
    health = '🟡 Warning';
    issues.push(`Đã gặp ${usage.failRuns} lần lỗi trong quá trình sử dụng thực tế`);
    suggestions.push('Rà soát lại ngữ cảnh kích hoạt để tránh gọi nhầm skill');
  } else {
    health = '🟢 Good';
  }
  if (hasEval && stale.length > 0) {
    issues.unshift(`Báo cáo eval đã cũ so với skill: ${stale.join('; ')}. Điểm ${info.score.toFixed(1)}/10 là của bản trước, chưa phản ánh bản hiện tại.`);
    suggestions.unshift('Đo lại để cập nhật điểm');
    if (health === '🟢 Good') health = '🟡 Warning (Stale Eval)';
  }
  if ((usage?.failRuns ?? 0) > 0 && !issues.some((i) => i.includes('lần lỗi'))) issues.push(`Đã ghi nhận ${usage.failRuns} lần thất bại trong runtime`);
  return { health, issues, suggestions };
}

/** Why a report is older than the skill it scored: its hash differs from the skill's now, or (a report with no hash) the skill's files were saved after it. */
export function staleReasons(folder, report, mtimeMs) {
  if (typeof report.skill_hash === 'string' && report.skill_hash) return report.skill_hash === skillHashOf(folder) ? [] : ['SKILL.md hoặc ca đo đã đổi sau lần đo'];
  const newer = ['SKILL.md', 'cases.jsonl'].filter((f) => fs.existsSync(path.join(folder, f)) && fs.statSync(path.join(folder, f)).mtimeMs > mtimeMs + MTIME_TOLERANCE_MS);
  return newer.length ? [`${newer.join(' và ')} mới hơn báo cáo (báo cáo không có mã băm để so)`] : [];
}

const fmtRow = ({ name, category, suite, domain, usage, info, health, docPath }) => {
  const hasRuns = (usage?.totalRuns ?? 0) > 0;
  return {
    name,
    category,
    suite,
    domain,
    totalRuns: usage?.totalRuns ?? 0,
    lastUsed: usage?.lastUsed ?? null,
    successRate: hasRuns ? `${((usage.successRuns / usage.totalRuns) * 100).toFixed(0)}%` : 'N/A',
    evalScore: info?.score != null ? `${info.score.toFixed(1)}/10` : 'No Eval',
    delta: info?.delta != null ? `${(info.delta * 100).toFixed(0)}%` : 'N/A',
    health: health.health,
    issues: health.issues,
    suggestions: health.suggestions,
    proposedPatch: null,
    docPath,
  };
};

/** The rows of the table: every skill that ships with the engine and every skill learned for the person, newest use first, like the private board. */
export function skillBoard({ root = ENGINE_ROOT, vault = null, vaultName = null, usageFile = usageLogFile(), learned = [], installed = [] } = {}) {
  const { usage, skipped } = readUsage(usageFile);
  const reports = latestReports(vault);
  const rows = [];
  for (const b of bundledSkills(root)) {
    const folder = path.join(root, '.agents', 'skills', b.folder);
    const hit = reports[b.name] ?? null;
    const info = hit ? evalInfo(hit.report) : null;
    const u = usage[b.name] ?? usage[b.folder] ?? null;
    const stale = hit ? staleReasons(folder, hit.report, hit.mtimeMs) : [];
    rows.push(fmtRow({ name: b.folder, category: 'engine', suite: 'Đi kèm engine', domain: 'memory', usage: u, info, health: healthOf({ info, usage: u, stale, hasCases: Boolean(b.cases), skill: b.name }), docPath: `.agents/skills/${b.folder}/SKILL.md` }));
  }
  // plan-exempt — plans/261217-skills-everywhere/plan.md (Phase 1, T2): a skill an agent host installed on the machine and that is not stored; its text is not in the vault, so no docPath.
  for (const s of installed) {
    const u = usage[s.name] ?? null;
    const health = healthOf({ info: null, usage: u, hasCases: false, skill: s.name });
    health.suggestions.push(`Lưu vào vault: mg skill keep ${s.name} --apply`);
    rows.push(fmtRow({ name: s.name, category: 'installed', suite: 'Cài trên máy, chưa lưu', domain: 'installed', usage: u, info: null, health, docPath: null }));
  }
  for (const l of learned) {
    const u = usage[l.name] ?? null;
    const health = healthOf({ info: null, usage: u, hasCases: false, skill: l.name });
    if (l.status === 'invalid') health.issues.push(`Skill đã học chưa đạt chuẩn: ${(l.problems ?? []).join('; ')}`);
    rows.push(fmtRow({ name: l.name, category: 'learned', suite: 'Đã học cho bạn', domain: 'learned', usage: u, info: null, health, docPath: `${vaultName ? `${vaultName}/` : ''}skills-learned/${l.name}/SKILL.md` }));
  }
  rows.sort((a, b) => {
    if (a.lastUsed && b.lastUsed) return Date.parse(b.lastUsed) - Date.parse(a.lastUsed);
    if (a.lastUsed) return -1;
    if (b.lastUsed) return 1;
    return b.totalRuns - a.totalRuns || a.name.localeCompare(b.name);
  });
  return { skills: rows, usage_log: usageFile, usage_lines_skipped: skipped };
}

/** The board with the learned skills read from the vault (no freshness probe: the board must be instant and offline). `home` turns on the rows of the skills installed on the machine and not stored. */
export async function skillBoardFor({ root = ENGINE_ROOT, vault = null, vaultName = null, usageFile, home } = {}) {
  const learned = vault ? (await learnedSkills(vault, { check: false })).skills : [];
  return skillBoard({ root, vault, vaultName, usageFile, learned, installed: installedSkills({ home, root, vault }) });
}
