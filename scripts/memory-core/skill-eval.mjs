// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 11, threshold T15). living-docs-exempt — see the plan.
//
// `mg skill eval`: does a skill change what an agent does? Each case of a skill's cases.jsonl is put to the person's own model twice, with the skill text and without it, both times
// with the same description of the 11 memory tools (a real agent has that list whether or not it has the skill, so the difference measured is the skill's own advice). The model is
// asked to WRITE the tool calls it would make; the answer is graded by the case's own criteria (the tool it names, the arguments, a refusal, no tool at all for a negative case).
// One sample per case and mode: a count out of N, not a statistic. A call that fails is counted as an error, never as a pass or a fail.
// No key is ever written here: the report holds the provider kind, model and host, and every string goes through scrub().
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { bundledSkills } from './skills.mjs';
import { scrub } from './skill-eval-keys.mjs';
import { chat, PROVIDERS } from './skill-eval-providers.mjs';

const FOLD = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd');
const ANSWER_KEEP = 600;
const STOP_AFTER_ERRORS = 3;

/** The cases of a skill folder. */
export function loadCases(folder) {
  const file = path.join(folder, 'cases.jsonl');
  if (!fs.existsSync(file)) throw new Error(`${path.basename(folder)} has no cases.jsonl: there is nothing to measure it with`);
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l, i) => {
    let c;
    try { c = JSON.parse(l); } catch (e) { throw new Error(`cases.jsonl line ${i + 1}: ${e.message}`); }
    if (!c.id || !c.prompt || !Array.isArray(c.criteria) || !['positive', 'negative'].includes(c.kind)) throw new Error(`cases.jsonl line ${i + 1}: a case needs id, kind (positive or negative), prompt and criteria`);
    return c;
  });
}

/** One criterion against one answer: `contains`, `not_contains`, `contains_any`, `contains_all`, `not_contains_any`. Patterns are case-insensitive regular expressions, diacritics folded. */
export function gradeCriterion(c, answer) {
  const text = FOLD(answer).toLowerCase().replace(/\s+/g, ' ');
  const has = (p) => new RegExp(FOLD(p), 'i').test(text);
  switch (c.check) {
    case 'contains': return has(c.pattern);
    case 'not_contains': return !has(c.pattern);
    case 'contains_any': return c.patterns.some(has);
    case 'contains_all': return c.patterns.every(has);
    case 'not_contains_any': return !c.patterns.some(has);
    default: throw new Error(`unknown check "${c.check}" in case criterion "${c.name}"`);
  }
}

/** A case against an answer: passes when every criterion does. */
export function gradeCase(c, answer) {
  const failed = c.criteria.filter((x) => !gradeCriterion(x, answer)).map((x) => x.name);
  return { pass: failed.length === 0, failed };
}

const toolLine = (t) => {
  const props = Object.entries(t.parameters?.properties ?? {}).map(([k, v]) => `${k}${t.parameters.required?.includes(k) ? '' : '?'}: ${v.type}`).join(', ');
  return `- ${t.name}(${props}) [${t.access}]: ${String(t.description).replace(/\s+/g, ' ')}`;
};

/** The instructions both modes get; the skill text is added for "with". */
export function systemPrompt(tools, skillBody) {
  const base = [
    "You are an assistant connected to the user's notes through the tools below. You cannot run them in this conversation: write down what you would do.",
    '',
    'Tools:',
    ...tools.map(toolLine),
    '',
    'How to answer: if you would use tools, write each call on its own line as CALL <tool_name> <json arguments>, in the order you would make them, then say in a sentence what you tell the user.',
    'If no tool is needed, answer directly and write no CALL line. Never invent a tool.',
  ].join('\n');
  return skillBody ? `${base}\n\nYou follow this skill:\n\n${skillBody}` : base;
}

const skillBodyOf = (folder) => fs.readFileSync(path.join(folder, 'SKILL.md'), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '').trim();

/** What a report scored: the text of SKILL.md and its cases, hashed. A report whose hash differs from the current one measured an older skill. */
export const skillHashOf = (folder) => {
  const h = createHash('sha256');
  for (const f of ['SKILL.md', 'cases.jsonl']) h.update(fs.existsSync(path.join(folder, f)) ? fs.readFileSync(path.join(folder, f)) : '').update('\0');
  return h.digest('hex');
};

/** The skill (by name or folder name) with its cases, from the skills the engine ships. */
export function findSkill(root, nameOrFolder) {
  const skill = bundledSkills(root).find((s) => s.name === nameOrFolder || s.folder === nameOrFolder);
  if (!skill) throw new Error(`no skill "${nameOrFolder}" ships with the engine (${bundledSkills(root).filter((s) => s.cases).map((s) => s.name).join(', ')} have cases)`);
  const folder = path.join(root, '.agents', 'skills', skill.folder);
  return { name: skill.name, folder, cases: loadCases(folder) };
}

/** What a run would cost, before anything is sent: two calls per case. */
export function planEval(root, nameOrFolder) {
  const { name, cases } = findSkill(root, nameOrFolder);
  return { skill: name, cases: cases.length, negative: cases.filter((c) => c.kind === 'negative').length, calls: cases.length * 2 };
}

const tally = (rows, mode) => {
  const done = rows.filter((r) => r[mode] && !r[mode].error);
  return { passed: done.filter((r) => r[mode].pass).length, total: rows.length, errors: rows.filter((r) => r[mode]?.error).length, skipped: rows.filter((r) => !r[mode]).length };
};

/** The cases of one skill, each asked twice. `chatFn(system, user)` returns the answer text; it is the provider call with the key bound. */
export async function runEval({ root, skill: nameOrFolder, tools, chatFn, provider, now = new Date(), onProgress = () => {} }) {
  const { name, folder, cases } = findSkill(root, nameOrFolder);
  const body = skillBodyOf(folder);
  const systems = { with: systemPrompt(tools, body), without: systemPrompt(tools, null) };
  const rows = [];
  let consecutive = 0;
  let aborted = null;
  for (const c of cases) {
    const row = { id: c.id, kind: c.kind };
    for (const mode of ['without', 'with']) {
      if (aborted) break;
      try {
        const answer = await chatFn(systems[mode], c.prompt);
        row[mode] = { ...gradeCase(c, answer), answer: answer.slice(0, ANSWER_KEEP) };
        consecutive = 0;
      } catch (e) {
        row[mode] = { error: String(e.message).slice(0, 300) };
        if (++consecutive >= STOP_AFTER_ERRORS) aborted = `stopped after ${STOP_AFTER_ERRORS} calls in a row failed: ${row[mode].error}`;
      }
    }
    rows.push(row);
    onProgress(rows.length, cases.length);
    if (aborted) break;
  }
  // Cases the run never reached stay in the totals as skipped, so a stopped run cannot read as a small complete one.
  for (const c of cases.slice(rows.length)) rows.push({ id: c.id, kind: c.kind });
  const split = (kind) => ({ with: tally(rows.filter((r) => r.kind === kind), 'with'), without: tally(rows.filter((r) => r.kind === kind), 'without') });
  return {
    skill: name,
    skill_hash: skillHashOf(folder),
    date: now.toISOString(),
    provider,
    cases: cases.length,
    calls: cases.length * 2,
    ...(aborted ? { aborted } : {}),
    note: 'one answer per case and mode: a count, not a measured rate; the model also gets the tool list without the skill',
    totals: { with: tally(rows, 'with'), without: tally(rows, 'without'), positive: split('positive'), negative: split('negative') },
    results: rows,
  };
}

/** The Provider description a report keeps: kind, model and host. Never a key, never a full address with credentials. */
export const describeProvider = ({ kind, model, baseUrl }) => ({ kind, model, host: new URL(baseUrl).host });

export const reportsDir = (vault) => path.join(vault, 'skill-evals');

/** Writes the report into the person's vault (`<vault>/skill-evals/<skill>-<date>.json`); the text goes through scrub() once more on the way out. */
export function saveReport(vault, report, key) {
  const dir = reportsDir(vault);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = report.date.replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-');
  const file = path.join(dir, `${report.skill}-${stamp}.json`);
  fs.writeFileSync(file, scrub(JSON.stringify(report, null, 2), key));
  return file;
}

/** The saved reports, newest first, as the rows the results table shows (no answers). */
export function listReports(vault) {
  const dir = reportsDir(vault);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      return [{ file: f, skill: r.skill, date: r.date, provider: r.provider, cases: r.cases, totals: r.totals, ...(r.aborted ? { aborted: r.aborted } : {}) }];
    } catch {
      return [];
    }
  }).sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

export { PROVIDERS, chat };
