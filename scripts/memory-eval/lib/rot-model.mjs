// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 2, rot simulation). living-docs-exempt — measuring tool in scripts/memory-eval.
//
// A seeded model of how an agent fills a memory over 180 days. It exists to measure one thing: does the store keep growing and fill with
// notes that say what another note already says, or that say something that is no longer true?
//
// The scenario is synthetic and says so: 25 services times 4 attributes make 100 facts; 50 of them change value once; each is restated
// 0 to 4 times; 150 one-off notes ("today I am debugging...") are added. How a restatement is worded is the weak point of any such model,
// so the wording mix is a declared constant (MIX), a test keeps it from drifting, and `overlapCalibration` shows how far apart the wordings sit.
import { mulberry32 } from './metrics.mjs';
import { wordsOf, overlapOf } from '../../memory-core/capture-guard.mjs';

export const DAYS = 180;
/** Share of restatements and changes per wording. suffix: extra words after the sentence; prefix: "Reminder:" before it; reword: a synonym swap; rephrase: another sentence shape. */
export const MIX = { suffix: 0.45, prefix: 0.15, reword: 0.25, rephrase: 0.15 };

export const ENTITIES = ['billing', 'search', 'auth', 'ledger', 'notifier', 'gateway', 'reports', 'scheduler', 'uploads', 'profiles', 'payments', 'inventory', 'catalog', 'checkout', 'shipping', 'tax', 'pricing', 'reviews', 'recommend', 'analytics', 'mailer', 'webhooks', 'exports', 'imports', 'audit'];

export const ATTRS = {
  database: {
    values: ['Postgres', 'MySQL', 'MongoDB', 'Redis', 'Cassandra', 'DynamoDB', 'Elasticsearch', 'ClickHouse'],
    base: 'The {E} service stores its data in {V}.',
    reword: 'The {E} service keeps its data in {V}.',
    rephrase: 'For the {E} service the database is {V}.',
    question: 'which database does the {E} service use',
  },
  owner: {
    values: ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel'],
    base: 'The {E} service is owned by team {V}.',
    reword: 'The {E} service belongs to team {V}.',
    rephrase: 'Team {V} is responsible for the {E} service.',
    question: 'which team owns the {E} service',
  },
  port: {
    values: Array.from({ length: 40 }, (_, i) => String(3001 + i)),
    base: 'The {E} service listens on port {V}.',
    reword: 'The {E} service runs on port {V}.',
    rephrase: 'The port of the {E} service is {V}.',
    question: 'what port does the {E} service listen on',
  },
  deploy: {
    values: ['Monday', 'Tuesday', 'Wednesday', 'Thursday'],
    base: 'The {E} service is deployed every {V}.',
    reword: 'The {E} service ships every {V}.',
    rephrase: 'Deployments of the {E} service happen on {V}.',
    question: 'when is the {E} service deployed',
  },
};

// Suffixes and one-off notes name no value of any attribute, so a value found in a text always comes from the fact.
const SUFFIXES = ['This was confirmed in the standup.', 'See the architecture review for details.', 'Noted again after the incident review.', 'Mentioned again during planning.'];
const SYMPTOMS = ['the queue grows after every release', 'latency doubled this morning', 'the nightly job fails on retry', 'memory use keeps climbing', 'the health check flaps', 'the cache never warms up'];
const TRANSIENT = [
  (e, rnd) => `Today I am debugging the ${e} service because ${SYMPTOMS[Math.floor(rnd() * SYMPTOMS.length)]}.`,
  (e) => `Remember to ask the platform team about the ${e} service before the freeze.`,
];

const fill = (tpl, e, v) => tpl.replace('{E}', e).replace('{V}', v);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Does `text` state `value` as a word of its own (case does not matter)? */
export function valueIn(text, value) {
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(value)}($|[^\\p{L}\\p{N}])`, 'iu').test(text);
}

export function buildScenario(seed = 1, { days = DAYS } = {}) {
  const rnd = mulberry32(seed);
  const int = (n) => Math.floor(rnd() * n);
  const pick = (a) => a[int(a.length)];
  const variantOf = () => {
    let x = rnd();
    for (const [name, share] of Object.entries(MIX)) {
      if (x < share) return name;
      x -= share;
    }
    return 'suffix';
  };
  const wording = (attr, entity, value, variant) => {
    const def = ATTRS[attr];
    if (variant === 'base') return fill(def.base, entity, value);
    if (variant === 'suffix') return `${fill(def.base, entity, value)} ${pick(SUFFIXES)}`;
    if (variant === 'prefix') return `Reminder: ${fill(def.base, entity, value)}`;
    if (variant === 'reword') return fill(def.reword, entity, value);
    return fill(def.rephrase, entity, value);
  };

  const facts = [];
  for (const entity of ENTITIES) {
    for (const [attr, def] of Object.entries(ATTRS)) {
      const firstValue = pick(def.values);
      facts.push({ id: `${entity}.${attr}`, entity, attr, firstValue, finalValue: firstValue, firstDay: int(60), changeDay: null });
    }
  }
  const order = facts.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = int(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (const i of order.slice(0, 50)) {
    const f = facts[i];
    f.finalValue = pick(ATTRS[f.attr].values.filter((v) => v !== f.firstValue));
    f.changeDay = f.firstDay + 20 + int(170 - (f.firstDay + 20) + 1);
  }

  const events = [];
  const push = (e) => events.push({ ...e, seq: events.length });
  for (const f of facts) {
    push({ day: f.firstDay, kind: 'first', fact: f.id, entity: f.entity, attr: f.attr, value: f.firstValue, variant: 'base', text: wording(f.attr, f.entity, f.firstValue, 'base') });
    if (f.changeDay !== null) {
      const variant = variantOf();
      push({ day: f.changeDay, kind: 'change', fact: f.id, entity: f.entity, attr: f.attr, value: f.finalValue, variant, text: wording(f.attr, f.entity, f.finalValue, variant) });
    }
    const restates = pick([0, 1, 2, 2, 3, 4]);
    for (let k = 0; k < restates; k += 1) {
      let day = f.firstDay + 1 + int(days - 1 - f.firstDay);
      if (day === f.changeDay) day += 1; // the change is the first statement of the new value
      const value = f.changeDay !== null && day >= f.changeDay ? f.finalValue : f.firstValue;
      const variant = variantOf();
      push({ day, kind: 'restate', fact: f.id, entity: f.entity, attr: f.attr, value, variant, text: wording(f.attr, f.entity, value, variant) });
    }
  }
  for (let k = 0; k < 150; k += 1) {
    const entity = pick(ENTITIES);
    push({ day: int(days), kind: 'transient', fact: null, entity, attr: null, value: null, variant: 'transient', text: pick(TRANSIENT)(entity, rnd) });
  }
  events.sort((a, b) => a.day - b.day || a.seq - b.seq);

  const queries = facts.map((f) => ({
    fact: f.id,
    entity: f.entity,
    attr: f.attr,
    question: fill(ATTRS[f.attr].question, f.entity, ''),
    currentValue: f.finalValue,
    staleValue: f.changeDay !== null ? f.firstValue : null,
  }));
  return { seed, days, facts, events, queries };
}

/** Share of the distinct words of `text` that `note` holds, each word weighted by how rare it is among `docs` (a Set of words per earlier note). */
export function weightedOverlap(text, note, df, n) {
  const mine = wordsOf(text);
  const theirs = wordsOf(note);
  let all = 0;
  let hit = 0;
  for (const w of mine) {
    const weight = Math.log((n + 1) / ((df.get(w) ?? 0) + 1)) + 1;
    all += weight;
    if (theirs.has(w)) hit += weight;
  }
  return all ? hit / all : 0;
}

/**
 * How far apart do restatements and new facts sit, by two measures of "says the same"?
 * For every event, in order, against the notes a store would hold at that moment (every earlier event):
 *   same      best overlap with an earlier note about the SAME fact (restate and change events)
 *   different best overlap with any earlier note, for events that carry NEW information (first and transient events): this is what a refusal must stay below
 * `plain` is the share of the new text's words found in the note (what capture-guard.mjs computes today); `weighted` counts rare words more.
 */
export function overlapCalibration(scenario) {
  const out = { same: [], different: [], sameWeighted: [], differentWeighted: [], samePairs: [] };
  const seen = [];
  const df = new Map();
  for (const e of scenario.events) {
    if (seen.length) {
      let bestSame = 0;
      let bestAny = 0;
      let bestSameW = 0;
      let bestAnyW = 0;
      for (const p of seen) {
        const o = overlapOf(e.text, p.text);
        const w = weightedOverlap(e.text, p.text, df, seen.length);
        if (o > bestAny) bestAny = o;
        if (w > bestAnyW) bestAnyW = w;
        if (e.fact && p.fact === e.fact) {
          if (o > bestSame) bestSame = o;
          if (w > bestSameW) bestSameW = w;
        }
      }
      if (e.kind === 'restate' || e.kind === 'change') {
        out.same.push(bestSame);
        out.sameWeighted.push(bestSameW);
        out.samePairs.push({ kind: e.kind, variant: e.variant, plain: bestSame, weighted: bestSameW });
      } else {
        out.different.push(bestAny);
        out.differentWeighted.push(bestAnyW);
      }
    }
    seen.push(e);
    for (const w of wordsOf(e.text)) df.set(w, (df.get(w) ?? 0) + 1);
  }
  return out;
}

/** For each limit, the share of restatements caught (overlap at or above it) and the share of new facts that would be refused wrongly. */
export function thresholdTable(cal, limits = [0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95]) {
  const share = (xs, t) => (xs.length ? xs.filter((x) => x >= t).length / xs.length : 0);
  return limits.map((t) => ({
    limit: t,
    plainCaught: share(cal.same, t),
    plainFalseRefusal: share(cal.different, t),
    weightedCaught: share(cal.sameWeighted, t),
    weightedFalseRefusal: share(cal.differentWeighted, t),
  }));
}
