// plan-exempt — plans/261210-progress-screen/plan.md (Phase 2, thresholds T301 a to d); living-docs-exempt — a pure helper of the progress screen, described in the plan
//
// What the progress screen says about the rows `mg progress list --json` gives it. Pure, so a test checks the words and the order without a window.
// The screen only shows what `mg` counted: it does not read progress/ itself, and it never turns a count of files into something the count does not mean.

import { t, tn } from './i18n/core.ts';

export const STATUSES = ['planned', 'in-progress', 'blocked', 'done', 'note'] as const;
export type Status = (typeof STATUSES)[number];
/** The longest line `mg progress add` accepts (`MAX_TEXT` in scripts/memory-core/progress.mjs). */
export const MAX_TEXT = 300;

export interface ProgressLast {
  date: string;
  time: string;
  status: Status;
  text: string;
  metrics: string[];
  at: string;
}

export interface ProgressActivity {
  changed: number;
  newest: string | null;
  partial: boolean;
  folder: string;
}

/** One project of `mg progress list --json`. A project that is watched and has no line yet has `entries: 0` and `last: null`. */
export interface ProgressRow {
  project: string;
  entries: number;
  last: ProgressLast | null;
  age_days: number | null;
  stale: boolean;
  stale_days: number;
  by_status: Record<string, number>;
  vault: string | null;
  activity?: ProgressActivity | null;
  unlogged?: boolean;
  conflicts?: string[];
  message?: string;
}

/** One vault of `GET /api/progress-vaults`. */
export interface ProgressVault {
  name: string;
  path: string;
  mode: string;
  enabled: boolean;
}

/** The words of a status, one each. */
export function statusLabel(status: string): string {
  switch (status) {
    case 'planned': return t('Dự kiến');
    case 'in-progress': return t('Đang làm');
    case 'blocked': return t('Bị chặn');
    case 'done': return t('Xong');
    default: return t('Ghi nhận');
  }
}

/** The group a row sits in: 0 blocked, 1 stale and still open, 2 in progress or planned, 3 watched with no line yet, 4 done or note. */
function rank(r: ProgressRow): number {
  const status = r.last?.status;
  if (status === 'blocked') return 0;
  if (!r.last) return 3;
  if (status === 'done' || status === 'note') return 4;
  return r.stale ? 1 : 2;
}

/** What needs a look first: the rows in groups, the newest line first inside a group. The list that was given is not changed. */
export function orderRows(rows: readonly ProgressRow[]): ProgressRow[] {
  return [...rows].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    const x = a.last?.at ?? '';
    const y = b.last?.at ?? '';
    if (x !== y) return x < y ? 1 : -1;
    return a.project.localeCompare(b.project);
  });
}

/**
 * "N files changed since the last line", or null. A project with no line has no last line to count from, so mg counts every file it reaches: that number says nothing, and is never shown.
 * A plus after the number means the count stopped early.
 */
export function activityLine(r: ProgressRow): string | null {
  if (r.entries === 0 || !r.last) return null;
  const n = r.activity?.changed ?? 0;
  if (n <= 0) return null;
  const plus = r.activity?.partial ? '+' : '';
  return tn(n, '{n}{plus} file đổi từ dòng cuối', '{n}{plus} file changed since the last line', '{n}{plus} files changed since the last line', { plus });
}

/** How old the last line is, or null for a project with no line. */
export function ageLine(r: ProgressRow): string | null {
  if (r.age_days === null || r.age_days === undefined) return null;
  if (r.age_days <= 0) return t('hôm nay');
  return tn(r.age_days, '{n} ngày trước', '{n} day ago', '{n} days ago');
}

/**
 * One sentence about the copies a sync tool made of progress files, or null. `mg` gives the file names per project, not a sentence, so the count and at most three names are put together here.
 */
export function conflictNotice(rows: readonly ProgressRow[]): string | null {
  const names = rows.flatMap((r) => r.conflicts ?? []);
  if (names.length === 0) return null;
  const rest = names.length - 3;
  const shown = names.slice(0, 3).join(', ') + (rest > 0 ? tn(rest, ', và {n} tệp khác', ', and {n} more file', ', and {n} more files') : '');
  return tn(
    names.length,
    '{n} tệp trong progress/ trông như bản sao xung đột do công cụ đồng bộ tạo ra: {names}.',
    '{n} file in progress/ looks like a conflicted copy made by a sync tool: {names}.',
    '{n} files in progress/ look like conflicted copies made by a sync tool: {names}.',
    { names: shown },
  );
}

/** The rules of the server, so a line is refused here with a sentence instead of by a 400: a plain project name, one of the five statuses, one line of 1 to 300 characters. Null when it is fine. */
export function validateLine(line: { project: string; status: string; text: string }): string | null {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(line.project)) return t('Tên dự án chỉ gồm chữ thường, số và dấu gạch ngang, tối đa 64 ký tự.');
  if (!(STATUSES as readonly string[]).includes(line.status)) return t('Trạng thái phải là một trong: planned, in-progress, blocked, done, note.');
  if (line.text.trim() === '' || [...line.text].length > MAX_TEXT || /[\u0000-\u001f\u007f]/.test(line.text)) return t('Dòng ghi chỉ có một dòng, từ 1 đến {max} ký tự.', { max: MAX_TEXT });
  return null;
}

/**
 * The vault a new line of an existing project goes to: the one that already holds it, when it is still listed and switched on. A project that is not in the list has no vault:
 * the person chooses one, and nothing is chosen for them (the first writable vault can be the sample one).
 */
export function vaultFor(project: string, rows: readonly ProgressRow[], vaults: readonly ProgressVault[]): ProgressVault | null {
  const holder = rows.find((r) => r.project === project)?.vault;
  if (!holder) return null;
  return vaults.find((v) => v.name === holder && v.enabled) ?? null;
}

// plan-exempt — plans/261210-progress-screen/plan.md (Phase 3, thresholds T302 a to d): the forms of the progress screen. Nothing here calls the network; the bodies are what the routes of progress.rs read.

/** The vault a line is written to: the vault that already holds the project, whatever else was picked; for a new project the vault picked (by name); otherwise none. A vault that is switched off or not listed is none. */
export function chooseVault(project: string, rows: readonly ProgressRow[], vaults: readonly ProgressVault[], picked: string | null): ProgressVault | null {
  const holder = vaultFor(project, rows, vaults);
  if (holder) return holder;
  if (!picked) return null;
  return vaults.find((v) => v.name === picked && v.enabled) ?? null;
}

/** A sentence when the line cannot be sent: a rule of the line, or no vault. Null when it can. */
export function addError(line: { project: string; status: string; text: string }, vault: ProgressVault | null): string | null {
  const rule = validateLine(line);
  if (rule) return rule;
  return vault ? null : t('Chọn kho để ghi dòng này.');
}

/** The body of `POST /api/progress/add`. `new` is there only when the person said the name is a different project from the one it looks like. */
export function addBody(line: { project: string; status: string; text: string; vault: ProgressVault; isNew?: boolean }): Record<string, unknown> {
  return { project: line.project, status: line.status, text: line.text.trim(), root: line.vault.path, ...(line.isNew ? { new: true } : {}) };
}

/** The refusal of `mg` for a name that looks like another project ("did you mean"): the screen then asks whether it is a new project. */
export function lookAlikeError(message: string): boolean {
  return /did you mean/i.test(message);
}

/** A sentence when the folder to watch or the project is not acceptable, or there is no vault. Null when it is. The server checks again, and checks that the folder exists. */
export function watchError(entry: { project: string; folder: string }, vault: ProgressVault | null): string | null {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(entry.project)) return t('Tên dự án chỉ gồm chữ thường, số và dấu gạch ngang, tối đa 64 ký tự.');
  const folder = entry.folder.trim();
  if (folder === '') return t('Nhập đường dẫn thư mục cần theo dõi.');
  if (!folder.startsWith('/') || /[\u0000-\u001f\u007f]/.test(folder) || folder.split('/').includes('..')) return t('Thư mục phải là một đường dẫn tuyệt đối trên một dòng, bắt đầu bằng / và không có "..".');
  return vault ? null : t('Chọn kho để lưu thư mục theo dõi.');
}

/** The body of `POST /api/progress/watch`. */
export function watchBody(entry: { project: string; folder: string; vault: ProgressVault }): Record<string, unknown> {
  return { project: entry.project, folder: entry.folder.trim(), root: entry.vault.path };
}

/** The body of `POST /api/progress/unwatch`. */
export function unwatchBody(entry: { project: string; vault: ProgressVault }): Record<string, unknown> {
  return { project: entry.project, root: entry.vault.path };
}
