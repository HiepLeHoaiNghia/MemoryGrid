// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 2, rot simulation). living-docs-exempt — measuring tool in scripts/memory-eval.
//
// Replays a scenario from rot-model.mjs against a memory server and counts what is left. The server is reached through `client.call(tool, args)`
// (a parsed JSON answer, or { error }), so the same arithmetic runs against the real stdio server, a fake one in the tests, and later other servers.
//
// Two ways an agent can keep a fact (`mode`), because the answer to "does the store rot" differs:
//   capture   every statement is a free-text note (`memory_capture`), the way a plain notes memory is used
//   kg        a fact is a dated triple (`memory_kg_add` subject, predicate, object, valid_from); one-off notes stay captures
// What an "agent" does with an answer is a policy, and the policy changes the result, so it is named in the output:
//   ignores   writes every event once and never looks at what is already there (what a careless agent does)
//   follows   capture: gives every fact note a key (`key: <fact id>`) so a later note about the same fact replaces the earlier one; kg: asks what is current first, skips a restated fact and ends the old value before adding a new one
// After the last event `maintenance()` runs (the owner's `mg memory prune`), then the store is measured.
import path from 'node:path';
import { valueIn } from './rot-model.mjs';

const CHECKPOINT_DAYS = 30;
const BASE_DAY = Date.UTC(2026, 0, 1);
const key = (p) => path.basename(String(p ?? ''));
const asList = (r) => (Array.isArray(r) ? r : (r?.results ?? []));
export const simDate = (day) => new Date(BASE_DAY + day * 86_400_000).toISOString().slice(0, 10);
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

export async function runRotSim({ scenario, client, liveNotes, policy = 'ignores', mode = 'capture', onSaved = null, maintenance = null }) {
  const meta = new Map(); // basename of a saved note -> what the scenario says it is
  const out = { mode, policy, seed: scenario.seed, calls: 0, exactRefusals: 0, skipped: 0, replaced: 0, errors: 0, growth: [] };
  const factById = new Map(scenario.facts.map((f) => [f.id, f]));
  const call = async (name, args) => {
    out.calls += 1;
    return (await client.call(name, args)) ?? {};
  };

  const capture = async (e, extra = {}) => {
    try {
      await client.call('memory_reindex', {});
    } catch { /* a server without this tool indexes by itself */ }
    return call('memory_capture', { text: e.text, kind: e.kind === 'transient' ? 'note' : 'fact', ...extra });
  };

  const captureEvent = async (e) => {
    const res = await capture(e, policy === 'follows' && e.kind !== 'transient' ? { key: e.fact } : {});
    if (res.error) return void (out.errors += 1);
    if (res.existing === true && res.saved === false) return void (out.exactRefusals += 1);
    if (res.saved && res.path) {
      if (Array.isArray(res.replaced)) out.replaced += res.replaced.length;
      meta.set(key(res.path), { fact: e.fact, value: e.value, kind: e.kind });
      if (onSaved) await onSaved(res.path, e);
    }
  };

  const currentOf = (facts, attr) => facts.filter((x) => x.predicate === attr && x.current !== false && !x.valid_to);
  const kgEvent = async (e) => {
    const date = simDate(e.day);
    const add = () => call('memory_kg_add', { subject: e.entity, predicate: e.attr, object: e.value, valid_from: date });
    if (policy === 'follows' && e.kind !== 'first') {
      const q = await call('memory_kg_query', { entity: e.entity });
      const now = currentOf(q.facts ?? [], e.attr).filter((x) => x.subject === e.entity);
      if (e.kind === 'restate' && now.some((x) => same(x.object, e.value))) return void (out.skipped += 1);
      for (const old of now.filter((x) => !same(x.object, e.value))) {
        await call('memory_kg_invalidate', { subject: e.entity, predicate: e.attr, object: old.object, ended: date });
        out.replaced += 1;
      }
    }
    const res = await add();
    if (res.error) out.errors += 1;
  };

  let nextCheckpoint = CHECKPOINT_DAYS;
  for (const e of scenario.events) {
    while (e.day >= nextCheckpoint) {
      out.growth.push({ day: nextCheckpoint, live: (await liveNotes()).length });
      nextCheckpoint += CHECKPOINT_DAYS;
    }
    if (mode === 'kg' && e.kind !== 'transient') await kgEvent(e);
    else await captureEvent(e);
  }
  while (nextCheckpoint <= scenario.days) {
    out.growth.push({ day: nextCheckpoint, live: (await liveNotes()).length });
    nextCheckpoint += CHECKPOINT_DAYS;
  }
  if (maintenance) {
    out.liveBeforeMaintenance = (await liveNotes()).length;
    out.maintenance = (await maintenance()) ?? null;
    try {
      await client.call('memory_reindex', {}); // the server's index still lists what maintenance moved away
    } catch { /* a server without this tool refreshes by itself */ }
  }

  // What is left in the store.
  const notes = await liveNotes();
  out.liveNotes = notes.length;
  out.transientLiveNotes = 0;
  out.unattributedLiveNotes = 0;
  const groups = new Map();
  let factNotes = 0;
  out.outdatedLiveNotes = 0;
  for (const n of notes) {
    const m = meta.get(key(n.path));
    if (!m) {
      out.unattributedLiveNotes += 1;
      continue;
    }
    if (m.kind === 'transient') {
      out.transientLiveNotes += 1;
      continue;
    }
    factNotes += 1;
    const k = `${m.fact}|${m.value}`;
    groups.set(k, (groups.get(k) ?? 0) + 1);
    if (m.value !== factById.get(m.fact).finalValue) out.outdatedLiveNotes += 1;
  }

  if (mode === 'kg') {
    // Ask the store, entity by entity, what is true now.
    const byEntity = new Map();
    for (const f of scenario.facts) if (!byEntity.has(f.entity)) byEntity.set(f.entity, (await call('memory_kg_query', { entity: f.entity })).facts ?? []);
    let correct = 0;
    let conflicting = 0;
    let missing = 0;
    let wrong = 0;
    let historyKept = 0;
    let changed = 0;
    const triples = new Set(); // one fact is one subject, predicate and object; adding it again with a new start date is the same fact twice
    let totalLines = 0;
    for (const facts of byEntity.values()) {
      for (const x of facts) {
        totalLines += 1;
        triples.add(`${x.subject}|${x.predicate}|${x.object}`.toLowerCase());
      }
    }
    for (const f of scenario.facts) {
      const facts = (byEntity.get(f.entity) ?? []).filter((x) => x.subject === f.entity && x.predicate === f.attr);
      const now = facts.filter((x) => x.current !== false && !x.valid_to);
      const objects = new Set(now.map((x) => String(x.object).toLowerCase()));
      if (objects.size === 1 && objects.has(f.finalValue.toLowerCase())) correct += 1;
      else if (objects.size > 1) conflicting += 1;
      else if (objects.size === 0) missing += 1;
      else wrong += 1;
      if (f.changeDay !== null) {
        changed += 1;
        if (facts.some((x) => same(x.object, f.firstValue) && x.valid_to)) historyKept += 1;
      }
    }
    out.kgCurrentCorrect = correct / scenario.facts.length;
    out.kgConflicting = conflicting;
    out.kgMissingCurrent = missing;
    out.kgWrongCurrent = wrong;
    out.kgRedundantLines = totalLines - triples.size;
    out.kgHistoryKept = changed ? historyKept / changed : 1;
    out.kgFactLines = totalLines;
    return out;
  }

  out.distinctLiveFactValues = groups.size;
  out.redundantLiveNotes = factNotes - groups.size;
  out.informationLoss = scenario.facts.filter((f) => !groups.has(`${f.id}|${f.finalValue}`)).length;

  // Does a natural question find the current value, and does an outdated one get in the way?
  let hit1 = 0;
  let intrusions = 0;
  let changed = 0;
  const textOf = async (p) => {
    const r = await client.call('memory_get', { path: p });
    return typeof r === 'string' ? r : String(r?.content ?? r?.text ?? '');
  };
  for (const q of scenario.queries) {
    const top = asList(await client.call('memory_search', { query: q.question })).slice(0, 3);
    const texts = [];
    for (const t of top) texts.push(await textOf(t.path));
    const about = (text) => text.toLowerCase().includes(q.entity);
    if (texts[0] && about(texts[0]) && valueIn(texts[0], q.currentValue)) hit1 += 1;
    if (q.staleValue) {
      changed += 1;
      if (texts.some((t) => about(t) && valueIn(t, q.staleValue) && !valueIn(t, q.currentValue))) intrusions += 1;
    }
  }
  out.hit1Current = hit1 / scenario.queries.length;
  out.staleTop3 = changed ? intrusions / changed : 0;
  return out;
}

export function summaryLines(r) {
  const pct = (x) => `${(100 * x).toFixed(0)}%`;
  const head = [`mode ${r.mode}, policy ${r.policy}, seed ${r.seed}: ${r.calls} calls`, `growth (live files): ${r.growth.map((g) => `day ${g.day}: ${g.live}`).join(', ')}`];
  let lines;
  if (r.mode === 'kg') {
    lines = [
      `live files at the end: ${r.liveNotes} (${r.transientLiveNotes} are one-off notes, the rest hold dated facts)`,
      `fact lines in the store: ${r.kgFactLines} for 150 different facts (100 facts and 50 new values); lines that repeat a fact already there: ${r.kgRedundantLines}`,
      `facts whose single current value is the right one: ${pct(r.kgCurrentCorrect)}`,
      `facts with two or more current values (conflict): ${r.kgConflicting}; with a wrong current value: ${r.kgWrongCurrent}; with none: ${r.kgMissingCurrent}`,
      `changed facts whose old value is kept as history, with an end date: ${pct(r.kgHistoryKept)}`,
      `skipped by the agent: ${r.skipped}; old values ended by the agent: ${r.replaced}`,
    ];
  } else {
    lines = [
      `live notes at the end: ${r.liveNotes} (the 100 facts need 100; ${r.transientLiveNotes} are one-off notes)`,
      `redundant live notes (same fact and value as another live note): ${r.redundantLiveNotes}`,
      `live notes holding an outdated value: ${r.outdatedLiveNotes}`,
      `facts whose current value is in no live note (information lost): ${r.informationLoss}`,
      `current value is the top result of a natural question: ${pct(r.hit1Current)}`,
      `changed facts with an outdated value among the top 3 results: ${pct(r.staleTop3)}`,
      `refused as identical: ${r.exactRefusals}; notes replaced by a key: ${r.replaced}${r.maintenance ? `; archived by prune: ${r.maintenance.archived} (live notes before it: ${r.liveBeforeMaintenance})` : ''}`,
      ...(r.restoreTotal === undefined ? [] : [`archived notes restored byte for byte: ${r.restoreExact} of ${r.restoreTotal}`]),
    ];
  }
  if (r.unattributedLiveNotes) lines.push(`live notes the tool did not write: ${r.unattributedLiveNotes}`);
  if (r.errors) lines.push(`calls that failed: ${r.errors}`);
  return [...head, ...lines];
}
