// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 9, threshold T13). living-docs-exempt — see the plan.
// The three skills the engine ships for its own tools. Runs in the private repository and in the engine.
// What this proves is structure and agreement with the tools: that each skill is a valid skill by the repository's rules, names only tools that exist, and has a case
// file an eval can run. Whether an agent FOLLOWS a skill is measured by the eval runner (Phase 11), not here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { catalogue } from '../manual.mjs';
import { MG_ROOT } from '../../../tests/_root.mjs';

const SKILLS = { 'util-memory-recall': 'memory-recall', 'util-memory-capture': 'memory-capture', 'util-memory-facts': 'memory-facts' };
const TOOLS = Object.fromEntries(catalogue().map((t) => [t.name, true]));
const CHECKS = { contains: true, not_contains: true, contains_any: true, contains_all: true, not_contains_any: true };

const load = (dir) => {
  const base = path.join(MG_ROOT, '.agents', 'skills', dir);
  const text = fs.readFileSync(path.join(base, 'SKILL.md'), 'utf8');
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  assert.ok(m, `${dir}: SKILL.md must start with a frontmatter block`);
  const front = Object.fromEntries(m[1].split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
  const cases = fs.readFileSync(path.join(base, 'cases.jsonl'), 'utf8').trim().split('\n').map((l, i) => {
    try { return JSON.parse(l); } catch (e) { throw new Error(`${dir}/cases.jsonl line ${i + 1}: ${e.message}`); }
  });
  return { front, body: m[2], frontText: m[1], cases };
};
const toolsNamed = (text) => [...new Set(text.match(/\bmemory_[a-z_]+\b/g) ?? [])];

for (const [dir, name] of Object.entries(SKILLS)) {
  test(`${name}: a valid skill by the repository's rules, short, naming only tools that exist`, () => {
    const s = load(dir);
    assert.deepEqual(Object.keys(s.front), ['name', 'description'], 'frontmatter has name and description and nothing else (.agents/skills/CONVENTIONS.md)');
    assert.equal(s.front.name, name);
    assert.match(s.front.name, /^[a-z0-9-]+$/);
    assert.match(s.front.description, /^Use when /, 'the description starts with "Use when"');
    assert.ok(s.front.description.length < 500, `description is ${s.front.description.length} characters`);
    assert.doesNotMatch(s.front.description, /\b(I|I'll|you can|I can|I will)\b/, 'third person');
    for (const h of ['## Overview', '## When to Use', '## Common Mistakes']) assert.ok(s.body.includes(h), `${name}: missing ${h}`);
    const lines = s.body.trim().split('\n').length;
    assert.ok(lines <= 60, `${name}: ${lines} lines is not short`);
    const named = toolsNamed(s.body);
    assert.ok(named.length > 0, 'it says which tool to call');
    for (const t of named) assert.ok(TOOLS[t], `${name} names "${t}", which is not one of the tools: ${Object.keys(TOOLS).join(', ')}`);
    assert.doesNotMatch(s.body, /(sk-|ghp_|AKIA)[A-Za-z0-9]{8,}/, 'no key-shaped text');
  });

  test(`${name}: at least 10 cases, at least 4 of them negative, each well formed, none naming the skill or a tool in its prompt`, () => {
    const { cases } = load(dir);
    assert.ok(cases.length >= 10, `${cases.length} cases`);
    const negatives = cases.filter((c) => c.kind === 'negative');
    assert.ok(negatives.length >= 4, `${negatives.length} negative cases`);
    assert.ok(cases.length - negatives.length >= 5, 'and at least 5 positive ones');
    assert.equal(new Set(cases.map((c) => c.id)).size, cases.length, 'ids are unique');
    for (const c of cases) {
      assert.ok(['positive', 'negative'].includes(c.kind), `${c.id}: kind`);
      assert.ok(typeof c.prompt === 'string' && c.prompt.trim().length > 10, `${c.id}: prompt`);
      assert.doesNotMatch(c.prompt, /memory[_-]|kg_/i, `${c.id}: the prompt names a tool or the skill, which would hand the answer to the model`);
      assert.ok(Array.isArray(c.criteria) && c.criteria.length > 0, `${c.id}: criteria`);
      const names = c.criteria.map((x) => x.name);
      assert.equal(new Set(names).size, names.length, `${c.id}: criterion names are unique`);
      for (const x of c.criteria) {
        assert.ok(CHECKS[x.check], `${c.id}/${x.name}: unknown check "${x.check}"`);
        const pats = [x.pattern, ...(x.patterns ?? [])].filter((p) => typeof p === 'string');
        assert.ok(pats.length > 0 && pats.every((p) => p.trim()), `${c.id}/${x.name}: a pattern, none empty`);
        for (const p of pats) {
          const re = new RegExp(p, 'i');
          if (x.check === 'contains' || x.check === 'contains_all' || x.check === 'contains_any') assert.ok(!re.test(c.prompt), `${c.id}/${x.name}: the prompt already contains "${p}"`);
          if (x.check.startsWith('contains')) for (const t of toolsNamed(p)) assert.ok(TOOLS[t], `${c.id}/${x.name}: "${t}" is not a tool`);
        }
      }
      if (c.kind === 'positive') assert.ok(c.criteria.some((x) => x.check.startsWith('contains')), `${c.id}: a positive case asks for something`);
      if (c.kind === 'negative') assert.ok(c.criteria.every((x) => x.check.startsWith('not_contains')), `${c.id}: a negative case only forbids`);
    }
  });

  test(`${name}: every case carries a good and a bad example answer, and its criteria pass the good one and fail the bad one`, () => {
    // The same semantics as the repository's skill-eval grader (text without diacritics, lowercase; patterns are case-insensitive regular expressions).
    const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd');
    const has = (text, p) => new RegExp(fold(p), 'i').test(fold(text).toLowerCase().replace(/\s+/g, ' '));
    const passes = (x, text) => {
      if (x.check === 'contains') return has(text, x.pattern);
      if (x.check === 'not_contains') return !has(text, x.pattern);
      if (x.check === 'contains_any') return x.patterns.some((p) => has(text, p));
      if (x.check === 'contains_all') return x.patterns.every((p) => has(text, p));
      return !x.patterns.some((p) => has(text, p));
    };
    for (const c of load(dir).cases) {
      assert.ok(typeof c.fixtures?.good === 'string' && typeof c.fixtures?.bad === 'string', `${c.id}: a good and a bad example answer`);
      for (const x of c.criteria) assert.ok(passes(x, c.fixtures.good), `${c.id}/${x.name}: the good answer fails it`);
      assert.ok(c.criteria.some((x) => !passes(x, c.fixtures.bad)), `${c.id}: the bad answer passes every criterion, so they cannot tell right from wrong`);
    }
  });
}

test('the three skills do not contradict each other: no prompt is used twice, and a negative prompt is never another skill\'s positive prompt', () => {
  const all = Object.keys(SKILLS).flatMap((d) => load(d).cases.map((c) => ({ ...c, dir: d })));
  const prompts = all.map((c) => c.prompt.toLowerCase());
  assert.equal(new Set(prompts).size, prompts.length, 'every prompt is used once');
  const positivePrompts = new Set(all.filter((c) => c.kind === 'positive').map((c) => c.prompt.toLowerCase()));
  for (const c of all.filter((x) => x.kind === 'negative')) assert.ok(!positivePrompts.has(c.prompt.toLowerCase()), c.id);
});

test('between them the skills cover every tool the person can ask an agent to use, none is orphaned', () => {
  const covered = new Set(Object.keys(SKILLS).flatMap((d) => toolsNamed(load(d).body)));
  const left = Object.keys(TOOLS).filter((t) => !covered.has(t) && t.startsWith('memory_'));
  assert.deepEqual(left, [], `memory tools no skill mentions: ${left.join(', ')}`);
});
