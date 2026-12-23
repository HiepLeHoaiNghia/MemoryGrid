// plan: plans/261219-pm-preset/plan.md (Phase 1, T9)
// living-docs-exempt — internal library of the pm feature group; documented in docs/features/pm/pm-business-doc-standard/feature.md.
//
// The business-document standard as code: a direction log per project (what business development asked for, with ids D-001...), a template, and a
// verifier that refuses a document whose requirements cannot be traced to a direction or a ticket, or that has no way to tell when it is done.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRegistry } from '../mg-cli/lib/project-registry.mjs';

const TEMPLATE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates', 'business-doc.md');
const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const STATUSES = ['draft', 'review', 'approved', 'superseded'];
const KEY_RE = /\b[A-Z][A-Z0-9]+-\d+\b/g;
/** Ticket keys in a text. REQ-nnn and BR-nnn have the same shape and are this standard's own ids, not tickets. */
const ticketKeys = (s) => (String(s).match(KEY_RE) ?? []).filter((k) => !/^(REQ|BR)-/.test(k));
const dirOf = (project) => path.join('projects', project);
export const directionFile = (project) => path.join(dirOf(project), 'direction.md');

const knownProject = (root, project) => {
  if (!PROJECT_RE.test(String(project))) return false;
  if (existsSync(path.join(root, dirOf(project)))) return true;
  const reg = loadRegistry(root);
  return reg.ok && reg.projects.some((p) => p.project === project);
};
const clean = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();

/* ------------------------------------------------------------------ the direction log */

export function listDirections(root, project) {
  const file = path.join(root, directionFile(project));
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').map((l) => /^\| (D-\d+) \| (.*?) \| (.*?) \| (.*?) \| (.*?) \| (.*?) \|\s*$/.exec(l)).filter(Boolean)
    .map((m) => ({ id: m[1], date: m[2], source: m[3], text: m[4], impact: m[5], status: m[6] }));
}

/** Adds one direction and returns its id. The project must exist (a folder under projects/ or a registry row): a typo must not make a new project. */
export function addDirection({ root, project, source, text, impact = '', status = 'active', now = new Date() }) {
  if (!knownProject(root, project)) throw new Error(`unknown project "${project}": no folder projects/${project} and no row in the project registry`);
  if (!clean(source)) throw new Error('a direction needs a source (who or which meeting asked for it): --source');
  if (!clean(text)) throw new Error('a direction needs its text: --text');
  const list = listDirections(root, project);
  const id = `D-${String(Math.max(0, ...list.map((d) => Number(d.id.slice(2)))) + 1).padStart(3, '0')}`;
  const file = path.join(root, directionFile(project));
  mkdirSync(path.dirname(file), { recursive: true });
  if (!existsSync(file)) {
    writeFileSync(file, `---\nid: direction-${project}\ntype: direction-log\nproject: ${project}\n---\n# Định hướng kinh doanh: ${project}\n\nMỗi dòng là một điều bộ phận kinh doanh (BD) yêu cầu hoặc định hướng. Tài liệu nghiệp vụ truy vết về đây bằng mã D-nnn. Thêm bằng \`mg pm direction add\`.\n\n| ID | Ngày | Nguồn | Định hướng | Tác động | Trạng thái |\n|---|---|---|---|---|---|\n`);
  }
  const body = readFileSync(file, 'utf8');
  appendFileSync(file, `${body.endsWith('\n') ? '' : '\n'}| ${id} | ${now.toISOString().slice(0, 10)} | ${clean(source)} | ${clean(text)} | ${clean(impact)} | ${clean(status)} |\n`);
  return id;
}

/* ------------------------------------------------------------------ the template */

export function newBusinessDoc({ root, project, slug, title, owner, now = new Date() }) {
  if (!knownProject(root, project)) throw new Error(`unknown project "${project}"`);
  if (!SLUG_RE.test(String(slug))) throw new Error(`bad slug "${slug}": use lowercase letters, digits and hyphens`);
  const rel = path.join(dirOf(project), 'docs', `${slug}.md`);
  const file = path.join(root, rel);
  if (existsSync(file)) throw new Error(`${rel} already exists: nothing was overwritten`);
  const text = readFileSync(TEMPLATE, 'utf8')
    .replaceAll('{{id}}', `bizdoc-${project}-${slug}`).replaceAll('{{project}}', project).replaceAll('{{owner}}', clean(owner) || 'chưa rõ')
    .replaceAll('{{title}}', clean(title) || slug).replaceAll('{{date}}', now.toISOString().slice(0, 10));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  return { path: rel };
}

/* ------------------------------------------------------------------ the verifier */

const SECTIONS = [
  ['goal', /mục tiêu|business goal|goal/i],
  ['scope', /phạm vi|scope/i],
  ['stakeholders', /bên liên quan|stakeholder/i],
  ['rules', /quy tắc|business rule/i],
  ['requirements', /yêu cầu|requirement/i],
  ['questions', /câu hỏi|open question/i],
  ['trace', /truy vết|traceab/i],
  ['changelog', /lịch sử|changelog/i],
];

function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return { fm: null, rest: text };
  const fm = {};
  for (const l of m[1].split('\n')) {
    const kv = /^([a-z_]+):\s*(.*)$/.exec(l);
    if (!kv) continue;
    const list = /^\[(.*)\]$/.exec(kv[2].trim());
    fm[kv[1]] = list ? list[1].split(',').map((s) => s.trim()).filter(Boolean) : kv[2].trim();
  }
  return { fm, rest: text.slice(m[0].length) };
}

const sections = (body) => {
  const out = new Map();
  for (const chunk of body.split(/^## (?!#)/m).slice(1)) {
    const title = chunk.split('\n', 1)[0];
    const hit = SECTIONS.find(([, re]) => re.test(title));
    if (hit && !out.has(hit[0])) out.set(hit[0], chunk.slice(title.length));
  }
  return out;
};

/** @returns {{ok:boolean, errors:{rule:string,message:string}[], warnings:{rule:string,message:string}[]}} */
export function verifyBusinessDoc(text, { root, project = null } = {}) {
  const errors = [];
  const warnings = [];
  const err = (rule, message) => errors.push({ rule, message });
  const { fm, rest: withComments } = frontmatter(String(text ?? ''));
  // plan-exempt — one-line fix of a CodeQL alert. The template's own guidance comment is not content, and must not count as an unfilled placeholder; until none is left, because taking one out can put another together.
  let rest = withComments;
  for (let before = null; before !== rest;) { before = rest; rest = rest.replace(/<!--[\s\S]*?-->/g, ''); }
  if (!fm) {
    err('frontmatter', 'no frontmatter block (---) at the top');
    return { ok: false, errors, warnings };
  }
  for (const k of ['id', 'type', 'project', 'status', 'owner', 'last_reviewed', 'directions', 'tickets']) if (!(k in fm)) err('frontmatter', `frontmatter lacks "${k}"`);
  if (fm.type && fm.type !== 'business-doc') err('frontmatter', `type must be business-doc, not "${fm.type}"`);
  if (fm.status && !STATUSES.includes(fm.status)) err('frontmatter', `status must be one of ${STATUSES.join(', ')}, not "${fm.status}"`);
  if (fm.last_reviewed && !/^\d{4}-\d{2}-\d{2}$/.test(fm.last_reviewed)) err('frontmatter', 'last_reviewed must be YYYY-MM-DD');
  if (Array.isArray(fm.directions) && Array.isArray(fm.tickets) && !fm.directions.length && !fm.tickets.length) err('frontmatter', 'directions and tickets are both empty: a document must trace to something');

  for (const m of rest.matchAll(/<[^<>\n]{2,}>|\b(?:TODO|TBD)\b/g)) err('placeholder', `unfilled placeholder "${m[0]}"`);

  const sec = sections(rest);
  for (const [name] of SECTIONS) if (!sec.has(name)) err('section-missing', `section missing: ${name}`);

  const proj = project ?? (typeof fm.project === 'string' ? fm.project : null);
  const dirs = proj && root ? listDirections(root, proj) : [];
  const dirById = new Map(dirs.map((d) => [d.id, d]));
  const ruleIds = new Set((sec.get('rules') ?? '').match(/\bBR-\d+\b/g) ?? []);

  const reqText = sec.get('requirements') ?? '';
  const blocks = reqText.split(/^### (?=REQ-\d+)/m).slice(1);
  if (sec.has('requirements') && !blocks.length) err('no-requirements', 'the requirements section has no "### REQ-nnn" block');
  const reqIds = new Set();
  for (const b of blocks) {
    const id = /^(REQ-\d+)/.exec(b)?.[1];
    reqIds.add(id);
    const acc = /\*\*(?:Tiêu chí chấp nhận|Acceptance criteria)\*\*([\s\S]*?)(?=\*\*(?:Truy vết|Trace)|$)/i.exec(b);
    if (!acc || !/^- \S/m.test(acc[1])) err('req-no-acceptance', `${id} has no acceptance criterion (a "- " line under **Tiêu chí chấp nhận**)`);
    const tr = /\*\*(?:Truy vết|Trace):?\*\*:?([^\n]*)/i.exec(b);
    const refs = tr ? (tr[1].match(/\bD-\d+\b/g) ?? []).concat(ticketKeys(tr[1])) : [];
    if (!refs.length) err('req-no-trace', `${id} has no trace: name a direction (D-nnn) or a ticket key after **Truy vết:**`);
    for (const br of b.match(/\bBR-\d+\b/g) ?? []) if (!ruleIds.has(br)) err('unknown-rule', `${id} cites ${br}, which the business rules section does not define`);
  }

  const traceText = sec.get('trace') ?? '';
  for (const id of reqIds) if (id && !new RegExp(`\\b${id}\\b`).test(traceText)) err('req-not-in-table', `${id} is not in the traceability table`);
  for (const id of new Set(traceText.match(/\bREQ-\d+\b/g) ?? [])) if (!reqIds.has(id)) err('table-unknown-req', `the traceability table names ${id}, which no requirement defines`);

  const cited = new Set([...(Array.isArray(fm.directions) ? fm.directions : []), ...(rest.match(/\bD-\d+\b/g) ?? [])]);
  for (const id of [...cited].sort()) {
    const d = dirById.get(id);
    if (!d) err('unknown-direction', `${id} is not in the direction log projects/${proj ?? '<project>'}/direction.md`);
    else if (d.status !== 'active') warnings.push({ rule: 'inactive-direction', message: `${id} has status "${d.status}"` });
  }

  const open = (sec.get('questions') ?? '').match(/^- \[ \]/gm) ?? [];
  if (fm.status === 'approved' && open.length) err('approved-open-question', `status is approved but ${open.length} open question(s) remain`);
  if (sec.has('changelog') && !/^\| \d{4}-\d{2}-\d{2} /m.test(sec.get('changelog'))) err('changelog-empty', 'the change history has no dated row');

  const keys = new Set([...(Array.isArray(fm.tickets) ? fm.tickets : []), ...ticketKeys(rest)].filter((k) => /^[A-Z][A-Z0-9]+-\d+$/.test(k)));
  for (const k of [...keys].sort()) {
    if (root && !existsSync(path.join(root, 'derived', 'backlog', k.split('-')[0], `${k}.md`))) warnings.push({ rule: 'unknown-ticket', message: `${k} is not in derived/backlog (a typo, or the ticket is not synced yet)` });
  }
  return { ok: errors.length === 0, errors, warnings };
}
