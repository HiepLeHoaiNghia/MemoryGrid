// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 28, threshold T77); living-docs-exempt — the logic behind the Kết nối nguồn screen, described in the plan
// What the screen shows, decided here so a test can check it: the plain names of the sources, the rows of the list, the codes grouped by project, the default name of a key variable and the four steps of adding a connection.

import { t } from './i18n/core.ts';

export interface SourceInfo { name: string; label: string }
export interface ConnectionInfo { name: string; source: string }
export interface ScopeInfo { source: string; scope: string; projects: string[] }

/** The plain names of the three sources the app knows. The server's own label ("Ticket", "Pull request or issue", "Document") is the fallback for a source this table does not know. */
const PLAIN: Record<string, string> = { backlog: t('Phiếu việc (Backlog)'), github: t('PR và issue (GitHub)'), folder: t('Thư mục tài liệu') };

export function sourceName(source: string, backendLabel?: string): string {
  return PLAIN[source] ?? (backendLabel && backendLabel.trim() !== '' ? backendLabel : source);
}

export type ListRow =
  | { kind: 'connection'; key: string; source: string; connection: string }
  | { kind: 'source'; key: string; source: string };

/** One row per connection and one row per source that has none ("chưa nối"), in the order of the sources; a connection of a source the server does not list still gets its row, after the others. */
export function listRows(sources: readonly SourceInfo[], connections: readonly ConnectionInfo[]): ListRow[] {
  const rows: ListRow[] = [];
  for (const s of sources) {
    const own = connections.filter((c) => c.source === s.name);
    if (own.length === 0) rows.push({ kind: 'source', key: `s:${s.name}`, source: s.name });
    for (const c of own) rows.push({ kind: 'connection', key: `c:${c.name}`, source: s.name, connection: c.name });
  }
  const known = new Set(sources.map((s) => s.name));
  for (const c of connections) if (!known.has(c.source)) rows.push({ kind: 'connection', key: `c:${c.name}`, source: c.source, connection: c.name });
  return rows;
}

export interface ProjectGroup { project: string; codes: ScopeInfo[] }
export const UNASSIGNED = t('chưa gán'); // the language is fixed at load, so this constant is the same everywhere it is compared and shown

/** The codes grouped by the project they are under (a code under two projects forms its own group "a + b"), groups by name, "chưa gán" last; every code is in exactly one group. */
export function groupByProject(scopes: readonly ScopeInfo[]): ProjectGroup[] {
  const map = new Map<string, ScopeInfo[]>();
  for (const s of scopes) {
    const key = s.projects.length > 0 ? s.projects.join(' + ') : UNASSIGNED;
    const list = map.get(key);
    if (list) list.push(s);
    else map.set(key, [s]);
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a === UNASSIGNED ? 1 : b === UNASSIGNED ? -1 : a.localeCompare(b)))
    .map(([project, codes]) => ({ project, codes }));
}

/** Whether the form of a source asks for a key. None of the three sources the app knows does: GitHub reads through the `gh` that is signed in on the machine, Backlog through the MCP server (which holds its own login), a folder needs none. A source this app does not know is asked, and the key stays optional. */
export function needsKey(source: string): boolean {
  return !['backlog', 'github', 'folder'].includes(source);
}

/** The name of the variable a key is kept under, made from the name of the connection: capital letters, digits and underscores, starting with a letter (the server refuses anything else). */
export function defaultCredentialVar(connectionName: string): string {
  const body = connectionName.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (body === '') return '';
  return /^[A-Z]/.test(body) ? `${body}_KEY` : `MG_${body}_KEY`;
}

export type StepState = 'done' | 'now' | 'todo';

/** The steps of a connection: saved, key stored (only when the source takes a key), checked, switched on. The first one not done is the one the person is at. */
export function stepStates(p: { saved: boolean; keyOk: boolean; checked: boolean; enabled: boolean; withKey?: boolean }): StepState[] {
  const done = p.withKey === false ? [p.saved, p.checked, p.enabled] : [p.saved, p.keyOk, p.checked, p.enabled];
  const at = done.findIndex((d) => !d);
  return done.map((d, i) => (d ? 'done' : i === at ? 'now' : 'todo'));
}

export interface CodeRow { source: string; scope: string; projects: string[] }
export type CodeCheck = { ok: true; scope: string } | { ok: false; reason: string };

// The same shapes as SOURCES.*.scopeShape in scripts/mg-cli/lib/sources.mjs; `mg` stays the judge, this only answers at once for a typo.
const SHAPE: Record<string, { re: RegExp; noun: string; example: string }> = {
  github: { re: /^(?!\.{1,2}\/)[A-Za-z0-9_.-]+\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/, noun: 'repo GitHub', example: t('owner/repo, ví dụ AcmeHQ/billing-worker') },
  backlog: { re: /^[A-Z][A-Z0-9_]*$/, noun: t('mã Backlog'), example: t('chữ hoa, ví dụ PWXY') },
};

/** Whether a code the person typed can go to `project`: empty, wrong shape, or already there are refused here; anything else is handed to `mg`. */
export function checkCode(source: string, scope: string, project: string, rows: readonly CodeRow[]): CodeCheck {
  const code = scope.trim();
  if (code === '') return { ok: false, reason: t('Gõ mã trước.') };
  const shape = SHAPE[source];
  if (!shape) return { ok: false, reason: t('Nguồn "{source}" chưa cho thêm mã ở đây.', { source }) };
  if (!shape.re.test(code)) return { ok: false, reason: t('"{code}" không phải {noun} hợp lệ ({example}).', { code, noun: shape.noun, example: shape.example }) };
  const same = rows.find((r) => r.source === source && r.scope.toLowerCase() === code.toLowerCase());
  if (same && same.projects.includes(project)) return { ok: false, reason: t('{code} đã thuộc dự án {project}: không có gì để đổi.', { code, project }) };
  return { ok: true, scope: code };
}

export type NewProjectCheck = { ok: true; project: string | null } | { ok: false; reason: string };

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 43, T121): the same shape as NEW_PROJECT in scripts/mg-cli/lib/scope-map.mjs; `mg` stays the judge, this only answers at once for a typo.
const NEW_PROJECT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The name typed in the "Dự án mới" box: empty means the box is not used (`project: null`); otherwise the trimmed name, or the reason `mg` would refuse it. */
export function newProjectCheck(text: string): NewProjectCheck {
  const name = text.trim();
  if (name === '') return { ok: true, project: null };
  if (!NEW_PROJECT.test(name)) return { ok: false, reason: t('"{name}" không dùng làm tên dự án được: chỉ chữ, số, dấu chấm, gạch dưới, gạch ngang, bắt đầu bằng chữ hoặc số, tối đa 64 ký tự.', { name }) };
  return { ok: true, project: name };
}

/** The part of a `map` request that says the project is new: `{ newProject: true }` when `project` is not among the projects the registry lists, else `{}` (plan-exempt — plans/ms-261204-engine-app/plan.md, Phase 44, T123). The same name twice in a batch stays right when the list is not reloaded yet, because `mg --new-project` on a project that exists only assigns. */
export function newProjectFlag(project: string, known: readonly string[]): { newProject?: true } {
  return known.includes(project) ? {} : { newProject: true };
}

/** A project to offer for a repository, by its name only: the project (longest name first, at least 4 letters) whose name is part of the repository name, without case; or `null`. It is a button, never filled in by itself, and it can be wrong (`orca-acme` is not necessarily an acme repository). */
export function suggestProject(repoName: string, projects: readonly string[]): string | null {
  const name = repoName.toLowerCase();
  const byLength = [...projects].filter((p) => p.length >= 4).sort((a, b) => b.length - a.length || a.localeCompare(b));
  return byLength.find((p) => name.includes(p.toLowerCase())) ?? null;
}

/** The codes to add: only those ticked AND given a project, each with the project, in the order of the list. */
export function toAdd(list: readonly string[], picked: ReadonlyMap<string, string>, chosen: ReadonlySet<string>): { scope: string; project: string }[] {
  return list.flatMap((scope) => (chosen.has(scope) && picked.get(scope) ? [{ scope, project: picked.get(scope) as string }] : []));
}

/** The owner that most of the GitHub codes of the registry belong to (the box of the owner is filled with it), or `''`. */
export function commonOwner(scopes: readonly CodeRow[]): string {
  const count = new Map<string, number>();
  for (const s of scopes) if (s.source === 'github' && s.scope.includes('/')) count.set(s.scope.split('/')[0], (count.get(s.scope.split('/')[0]) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? '';
}
