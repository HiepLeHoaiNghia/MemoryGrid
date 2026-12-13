// plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b: the table of scope to project that the connections screen shows and edits; the plan is in develop).
// ADR: docs/decisions/2026-11-24-source-adapters.md (sections 5 and 10)
// living-docs-exempt — mg-cli host lib, documented in docs/features/tooling/source-connectors/feature.md (Connections screen).
//
// Which scopes (a Backlog key, a repository, an export folder name) exist, and which project each one belongs to. The reading side is `listScopes`; the writing side is
// `mapScope`, the ONLY writer of `projects/00-project-registry.md` in MG. It changes one line (the `sources` line of one project entry) and nothing else: the registry is a
// document a person edits and reads, so a re-formatted block would bury their diff. It refuses a registry it cannot edit that way, and it rolls back when the result does
// not load or has a problem the file did not have before.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { SOURCES } from './sources.mjs';
import { REGISTRY_FILE, loadRegistry, parseRegistry, checkRegistry, projectsOfScope } from './project-registry.mjs'; // plan-exempt — plans/261124-source-adapters/plan.md: the change is checked from its text before it is written
import { atomicWrite } from './line-format.mjs';

const BLOCK_RE = /```json\s*\n([\s\S]*?)\n```/g;
const SOURCES_LINE = /^(\s*)"sources":\s*(\{.*\}),?\s*$/;

/**
 * Every scope that the registry lists or that a connection names, with its projects. A row: `{ source, scope, projects, exclusive, connections }`.
 * Order: registry scopes first (table order, then file order), then the scopes only a connection names.
 */
export function listScopes(root, connections = [], { sources = SOURCES } = {}) {
  const reg = loadRegistry(root, { sources });
  const rows = new Map();
  const row = (source, scope) => {
    const key = `${source}\u0000${sources[source].fold(scope)}`;
    if (!rows.has(key)) rows.set(key, { source, scope, projects: [], exclusive: sources[source].exclusive === true, connections: [] });
    return rows.get(key);
  };
  if (reg.ok) {
    for (const p of reg.projects) {
      for (const [source, list] of Object.entries(p.sources)) {
        if (!Object.hasOwn(sources, source)) continue; // plan-exempt — plans/261124-source-adapters/plan.md: "constructor" is no source
        for (const scope of list) {
          const r = row(source, scope);
          if (!r.projects.includes(p.project)) r.projects.push(p.project);
        }
      }
    }
  }
  for (const c of connections) {
    const def = sources[c.source];
    if (!def || c.valid === false) continue;
    for (const scope of def.scopesOfConnection?.(c.settings ?? {}) ?? []) {
      const r = row(c.source, scope);
      if (!r.connections.includes(c.name)) r.connections.push(c.name);
    }
  }
  return {
    registry: { ok: reg.ok, error: reg.error, ...(reg.missing ? { missing: true } : {}) }, // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 35, T104)
    projects: reg.ok ? reg.projects.map((p) => p.project) : [],
    scopes: [...rows.values()],
  };
}

const inline = (sourcesObj) => (Object.keys(sourcesObj).length ? `{ ${Object.entries(sourcesObj).map(([name, list]) => `${JSON.stringify(name)}: [${list.map((s) => JSON.stringify(s)).join(', ')}]`).join(', ')} }` : '{}');

/** The line span `[start, end)` of the entry of `project` inside the lines of one JSON block, or null. Entries start at `  {` and end at `  }` (two spaces, the way the file is written). */
function entrySpan(lines, project) {
  const at = lines.findIndex((l) => l.trim() === `"project_id": ${JSON.stringify(project)},`);
  if (at < 0) return null;
  let start = at;
  while (start >= 0 && !/^ {2}\{\s*$/.test(lines[start])) start -= 1;
  let end = at;
  while (end < lines.length && !/^ {2}\},?\s*$/.test(lines[end])) end += 1;
  return start >= 0 && end < lines.length ? [start, end + 1] : null;
}

function refuse(message) {
  throw new Error(message);
}

/** What each action does to the list of scopes of one source in one project. A table, so an unknown action is refused instead of read as a flag. */
const ACTIONS = {
  assign: { assigned: true, nothingToDo: (has) => has, apply: (list, scope) => [...list, scope] },
  unassign: { assigned: false, nothingToDo: (has) => !has, apply: (list, _scope, same) => list.filter((s) => !same(s)) },
};

/**
 * Puts `scope` of `source` under `project` in the registry (`action: 'assign'`), or takes it out (`action: 'unassign'`). Returns `{ changed, assigned }`.
 * Refused with the reason, and the file left as it was: an unknown source, project or action, a scope not shaped like one, a registry that is missing or cannot be edited one line at a
 * time, or a result the registry checks reject (for example a Backlog key another project already owns).
 */
export function mapScope(root, { source, scope, project, action = 'assign', create = false }, { sources = SOURCES } = {}) { // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 42, T117): `create` makes the registry or the project entry that is not there yet
  if (!Object.hasOwn(ACTIONS, action)) refuse(`unknown action "${action}" (known: ${Object.keys(ACTIONS).join(', ')})`);
  const act = ACTIONS[action];
  const def = Object.hasOwn(sources, source) ? sources[source] : null;
  if (!def) refuse(`"${source}" is not a known source (known: ${Object.keys(sources).join(', ')})`);
  if (!def.scopeShape.test(scope)) refuse(`"${scope}" is not a ${def.scopeNoun} (example: ${def.scopeExample})`);
  const file = path.join(root, REGISTRY_FILE);
  if (!existsSync(file)) {
    if (!create) refuse(`no project registry at ${REGISTRY_FILE}: add --new-project to create it with the project "${project}"`);
    if (!act.assigned) refuse(`no project registry at ${REGISTRY_FILE}: there is nothing to take out`);
    const fresh = newRegistryText(project, source, scope);
    const made = parseRegistry(fresh, { sources });
    if (!made.ok) refuse(made.error);
    mkdirSync(path.dirname(file), { recursive: true });
    atomicWrite(file, fresh);
    return { changed: true, assigned: true, created: true };
  }
  const text = readFileSync(file, 'utf8');
  const before = loadRegistry(root, { sources });
  if (!before.ok) refuse(before.error);
  const known = before.projects.some((p) => p.project === project);
  if (!known && !create) refuse(`no project "${project}" in ${REGISTRY_FILE} (known: ${before.projects.map((p) => p.project).join(', ')}): add --new-project to add it`);
  if (!known && !act.assigned) refuse(`no project "${project}" in ${REGISTRY_FILE}: there is nothing to take out`);
  const owners = projectsOfScope(before, source, scope).filter((p) => p !== project);
  if (act.assigned && def.exclusive && owners.length) refuse(`${def.scopeNoun} ${scope} already belongs to ${owners[0]}: take it out of ${owners[0]} first (mg source map ${source} ${scope} ${owners[0]} --remove)`);

  let blockIndex = -1;
  let next = known ? null : withNewEntry(text, project, source, scope);
  for (const m of known ? text.matchAll(BLOCK_RE) : []) {
    const body = m[1];
    const lines = body.split('\n');
    const span = entrySpan(lines, project);
    if (!span) continue;
    const [start, end] = span;
    const idx = lines.slice(start, end).findIndex((l) => SOURCES_LINE.test(l));
    const preferred = lines.slice(start, end).findIndex((l) => /^\s*"preferred_agent":/.test(l));
    if (idx < 0 && preferred < 0) refuse(`the entry of ${project} in ${REGISTRY_FILE} has no one-line "sources" and no "preferred_agent" line to put it before: edit that entry by hand`);
    if (idx < 0 && lines.slice(start, end).some((l) => /^\s*"sources":/.test(l))) refuse(`the "sources" of ${project} spans several lines: it has to be on one line to be edited here, edit it by hand`);
    const current = idx >= 0 ? JSON.parse(SOURCES_LINE.exec(lines[start + idx])[2]) : {};
    const list = Array.isArray(current[source]) ? current[source].filter((s) => typeof s === 'string') : [];
    const folded = def.fold(scope);
    const has = list.some((s) => def.fold(s) === folded);
    if (act.nothingToDo(has)) return { changed: false, assigned: act.assigned };
    const updatedList = act.apply(list, scope, (s) => def.fold(s) === folded);
    const updated = { ...current };
    if (updatedList.length) updated[source] = updatedList;
    else delete updated[source];
    const indent = idx >= 0 ? SOURCES_LINE.exec(lines[start + idx])[1] : /^(\s*)/.exec(lines[start + preferred])[1];
    const newLine = `${indent}"sources": ${inline(updated)},`;
    if (idx >= 0) lines[start + idx] = newLine.replace(/,$/, /,\s*$/.test(lines[start + idx]) ? ',' : '');
    else lines.splice(start + preferred, 0, newLine);
    blockIndex = m.index + m[0].indexOf(m[1]);
    next = text.slice(0, blockIndex) + lines.join('\n') + text.slice(blockIndex + body.length);
    break;
  }
  if (next === null) refuse(`could not find the entry of ${project} in ${REGISTRY_FILE}`);

  // Checked BEFORE anything is written: the registry the change would produce must load, and must have no problem the file does not have now.
  const after = parseRegistry(next, { sources });
  const was = new Set(checkRegistry(before));
  const fresh = checkRegistry(after).filter((p) => !was.has(p));
  if (!after.ok || fresh.length) refuse(after.ok ? fresh.join('; ') : after.error);
  atomicWrite(file, next);
  return { changed: true, assigned: act.assigned, ...(known ? {} : { projectAdded: true }) };
}

const NEW_PROJECT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The lines of one registry entry in the shape `mapScope` edits one line at a time (`"sources"` on one line). A name that is not plain is refused: it goes into a JSON string and a markdown file. */
function entryLines(project, source, scope) {
  if (!NEW_PROJECT.test(project)) refuse(`"${project}" is not a name this command can add (letters, digits, dot, dash and underscore, at most 64)`);
  return ['  {', `    "project_id": ${JSON.stringify(project)},`, `    "sources": ${inline({ [source]: [scope] })}`, '  }'];
}

/** A registry file that holds one project. For a person who has none yet (the engine app): the file lives in their own vault, never in the install folder. */
function newRegistryText(project, source, scope) {
  return ['# Project registry', '', 'Which project a scope of a source (a Backlog key, a repository) belongs to. `mg source map` edits the `sources` line of an entry; the rest of this file is yours to edit.', '', '```json', '[', ...entryLines(project, source, scope), ']', '```', ''].join('\n');
}

/** `text` with one more entry at the end of its last JSON block; every other line stays as it was except the comma after the entry before. */
function withNewEntry(text, project, source, scope) {
  const blocks = [...text.matchAll(BLOCK_RE)];
  if (!blocks.length) refuse(`no JSON block in ${REGISTRY_FILE}: add the project by hand`);
  const m = blocks[blocks.length - 1];
  const lines = m[1].split('\n');
  let last = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (/^ {2}\},?\s*$/.test(lines[i])) {
      last = i;
      break;
    }
  }
  if (last < 0) refuse(`the last block of ${REGISTRY_FILE} has no entry in the shape this command edits (two spaces, then "{"): add the project by hand`);
  lines[last] = lines[last].replace(/,?\s*$/, ',');
  lines.splice(last + 1, 0, ...entryLines(project, source, scope));
  const at = m.index + m[0].indexOf(m[1]);
  return text.slice(0, at) + lines.join('\n') + text.slice(at + m[1].length);
}
