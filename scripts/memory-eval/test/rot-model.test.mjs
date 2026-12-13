// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 2, rot simulation). living-docs-exempt — test of a measuring tool in scripts/memory-eval.
import test from 'node:test';
import { overlapOf } from '../../memory-core/capture-guard.mjs';
import assert from 'node:assert/strict';
import { buildScenario, valueIn, overlapCalibration, thresholdTable, weightedOverlap, MIX } from '../lib/rot-model.mjs';
import { runRotSim } from '../lib/rot-run.mjs';

test('the same seed gives the same scenario byte for byte, another seed gives another', () => {
  const a = JSON.stringify(buildScenario(7));
  assert.equal(JSON.stringify(buildScenario(7)), a);
  assert.notEqual(JSON.stringify(buildScenario(8)), a);
});

test('the scenario has the shape the plan promises: 100 facts, 50 changes, 150 one-off notes, one question per fact', () => {
  const s = buildScenario(1);
  assert.equal(s.facts.length, 100);
  assert.equal(s.facts.filter((f) => f.finalValue !== f.firstValue).length, 50);
  assert.equal(s.events.filter((e) => e.kind === 'transient').length, 150);
  assert.equal(s.events.filter((e) => e.kind === 'first').length, 100);
  assert.equal(s.events.filter((e) => e.kind === 'change').length, 50);
  assert.equal(s.queries.length, 100);
  for (let i = 1; i < s.events.length; i += 1) assert.ok(s.events[i].day >= s.events[i - 1].day, 'events are in day order');
  assert.ok(s.events.every((e) => e.day >= 0 && e.day < 180));
});

test('ground truth is consistent: an event states the value that is true on its day, and the last statement of a fact is its final value', () => {
  const s = buildScenario(3);
  for (const f of s.facts) {
    const mine = s.events.filter((e) => e.fact === f.id);
    assert.equal(mine[0].kind, 'first', 'a fact is introduced before it is restated or changed');
    assert.equal(mine[0].value, f.firstValue);
    assert.ok(f.changeDay === null || f.changeDay > mine[0].day);
    for (const e of mine) {
      const expected = f.changeDay !== null && e.day >= f.changeDay ? f.finalValue : f.firstValue;
      assert.equal(e.value, expected, `${f.id} day ${e.day}`);
      assert.ok(valueIn(e.text, e.value), `the text of ${f.id} names its value`);
      assert.ok(e.text.toLowerCase().includes(f.entity), `the text of ${f.id} names its service`);
    }
    assert.equal(mine.at(-1).value, f.finalValue);
    if (f.changeDay !== null) assert.notEqual(f.finalValue, f.firstValue);
  }
});

test('the wording mix of restatements follows the declared mix within a few points (a drift would change every result)', () => {
  let total = 0;
  const seen = {};
  for (let seed = 1; seed <= 20; seed += 1) {
    for (const e of buildScenario(seed).events) {
      if (e.kind !== 'restate' && e.kind !== 'change') continue;
      seen[e.variant] = (seen[e.variant] ?? 0) + 1;
      total += 1;
    }
  }
  for (const [name, share] of Object.entries(MIX)) assert.ok(Math.abs((seen[name] ?? 0) / total - share) < 0.04, `${name}: ${(seen[name] ?? 0) / total} against ${share}`);
});

test('calibration gives, per limit, shares that only fall as the limit rises, and a lower weighted overlap when only a rare word differs', () => {
  const c = overlapCalibration(buildScenario(1));
  assert.ok(c.same.length > 100 && c.different.length > 100);
  assert.ok([...c.same, ...c.different, ...c.sameWeighted, ...c.differentWeighted].every((x) => x >= 0 && x <= 1));
  const t = thresholdTable(c);
  for (let i = 1; i < t.length; i += 1) {
    assert.ok(t[i].plainCaught <= t[i - 1].plainCaught && t[i].plainFalseRefusal <= t[i - 1].plainFalseRefusal);
    assert.ok(t[i].weightedCaught <= t[i - 1].weightedCaught && t[i].weightedFalseRefusal <= t[i - 1].weightedFalseRefusal);
  }
  // Same sentence about two services, one rare word apart: the plain overlap stays high, the weighted one drops (the rare word counts more).
  const df = new Map([['the', 90], ['service', 90], ['stores', 30], ['data', 30], ['postgres', 12], ['billing', 4]]);
  const plain = overlapOf('The auth service stores its data in Postgres.', 'The billing service stores its data in Postgres.');
  const weighted = weightedOverlap('The auth service stores its data in Postgres.', 'The billing service stores its data in Postgres.', df, 100);
  assert.ok(plain > 0.8 && weighted < plain, `plain ${plain}, weighted ${weighted}`);
});

// A fake MCP client, so that the tool's own arithmetic is checked without any real server.
function fakeServer({ dedupe }) {
  const notes = [];
  let n = 0;
  return {
    client: {
      async call(name, args) {
        if (name === 'memory_reindex') return { ok: true };
        if (name === 'memory_capture') {
          if (dedupe) {
            const hit = notes.find((x) => x.text === args.text);
            if (hit) return { saved: false, existing: true, path: hit.path };
          }
          n += 1;
          const path = `captures/n${n}.md`;
          notes.push({ path, text: args.text });
          return { saved: true, path };
        }
        if (name === 'memory_search') {
          const words = String(args.query).toLowerCase().split(/\W+/).filter((w) => w.length > 2);
          const scored = notes.map((x) => ({ path: x.path, score: words.filter((w) => x.text.toLowerCase().includes(w)).length })).filter((x) => x.score > 0);
          return scored.sort((a, b) => b.score - a.score || (a.path < b.path ? 1 : -1)).slice(0, 5).map((x) => ({ path: x.path, snippet: '' }));
        }
        if (name === 'memory_get') return { path: args.path, content: notes.find((x) => x.path === args.path)?.text ?? '' };
        throw new Error(`fake server has no ${name}`);
      },
    },
    liveNotes: () => notes.map((x) => ({ path: x.path, text: x.text })),
  };
}

test('a server that stores every capture ends with one live note per event, and the tool counts the waste', async () => {
  const s = buildScenario(2);
  const fake = fakeServer({ dedupe: false });
  const r = await runRotSim({ scenario: s, client: fake.client, liveNotes: fake.liveNotes, policy: 'ignores' });
  assert.equal(r.liveNotes, s.events.length);
  const factEvents = s.events.filter((e) => e.kind !== 'transient').length;
  assert.equal(r.redundantLiveNotes + r.distinctLiveFactValues, factEvents, 'every fact note is either the first note of its fact and value or redundant');
  assert.ok(r.outdatedLiveNotes > 0, 'old values are still live');
  assert.equal(r.informationLoss, 0, 'nothing was thrown away');
  assert.ok(r.growth.length >= 5);
});

test('a server that refuses only byte-identical text barely helps, and the tool shows that instead of hiding it', async () => {
  const s = buildScenario(2);
  const none = fakeServer({ dedupe: false });
  const some = fakeServer({ dedupe: true });
  const a = await runRotSim({ scenario: s, client: none.client, liveNotes: none.liveNotes, policy: 'ignores' });
  const b = await runRotSim({ scenario: s, client: some.client, liveNotes: some.liveNotes, policy: 'ignores' });
  assert.ok(b.liveNotes <= a.liveNotes);
  assert.ok(b.liveNotes > 0.8 * a.liveNotes, `byte-identical text is rare in this scenario: ${b.liveNotes} against ${a.liveNotes}`);
});

// A fake server for the dated-fact tools: it only appends and ends facts, exactly as the real tools are specified.
function fakeKgServer() {
  const facts = [];
  const notes = [];
  return {
    client: {
      async call(name, args) {
        if (name === 'memory_reindex') return { ok: true };
        if (name === 'memory_capture') {
          notes.push({ path: `captures/n${notes.length + 1}.md`, text: args.text });
          return { saved: true, path: notes.at(-1).path };
        }
        if (name === 'memory_kg_add') {
          facts.push({ subject: args.subject, predicate: args.predicate, object: args.object, valid_from: args.valid_from, valid_to: null });
          return { id: String(facts.length), path: `kg/${args.subject}.md` };
        }
        if (name === 'memory_kg_invalidate') {
          let updated = 0;
          for (const f of facts) if (f.subject === args.subject && f.predicate === args.predicate && f.object === args.object && !f.valid_to) { f.valid_to = args.ended; updated += 1; }
          return { updated };
        }
        if (name === 'memory_kg_query') return { entity: args.entity, facts: facts.filter((f) => f.subject === args.entity).map((f) => ({ ...f, current: !f.valid_to })) };
        throw new Error(`fake server has no ${name}`);
      },
    },
    liveNotes: () => [...new Set(facts.map((f) => `kg/${f.subject}.md`))].map((p) => ({ path: p, text: '' })).concat(notes),
  };
}

test('kg mode, an agent that only appends: every changed fact ends with two current values, and the tool counts them', async () => {
  const s = buildScenario(4);
  const fake = fakeKgServer();
  const r = await runRotSim({ scenario: s, client: fake.client, liveNotes: fake.liveNotes, policy: 'ignores', mode: 'kg' });
  assert.equal(r.kgConflicting, 50, 'each of the 50 changed facts has the old and the new value current');
  assert.equal(r.kgCurrentCorrect, 0.5, 'only the 50 facts that never changed are right');
  assert.ok(r.kgRedundantLines > 0, 'restated facts add the same fact again with a new start date');
  assert.equal(r.kgHistoryKept, 0, 'nothing was ended, so no old value has an end date');
});

test('kg mode, an agent that asks first and ends the old value: no conflict, every current value right, history kept', async () => {
  const s = buildScenario(4);
  const fake = fakeKgServer();
  const r = await runRotSim({ scenario: s, client: fake.client, liveNotes: fake.liveNotes, policy: 'follows', mode: 'kg' });
  assert.equal(r.kgConflicting, 0);
  assert.equal(r.kgCurrentCorrect, 1);
  assert.equal(r.kgHistoryKept, 1);
  assert.equal(r.kgRedundantLines, 0);
  assert.ok(r.skipped > 0, 'restated facts were not added again');
});

// A fake server that replaces a note when a capture carries the key of an earlier one, the way the real server archives it.
function fakeKeyServer() {
  const notes = [];
  let n = 0;
  return {
    client: {
      async call(name, args) {
        if (name === 'memory_reindex') return { ok: true };
        if (name === 'memory_capture') {
          const replaced = args.key ? notes.filter((x) => x.key === args.key).map((x) => x.path) : [];
          for (const p of replaced) notes.splice(notes.findIndex((x) => x.path === p), 1);
          n += 1;
          const path = `captures/k${n}.md`;
          notes.push({ path, text: args.text, key: args.key ?? null });
          return { saved: true, path, ...(replaced.length ? { replaced } : {}) };
        }
        if (name === 'memory_search') {
          const words = String(args.query).toLowerCase().split(/\W+/).filter((w) => w.length > 2);
          return notes.map((x) => ({ path: x.path, score: words.filter((w) => x.text.toLowerCase().includes(w)).length })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || (a.path < b.path ? 1 : -1)).slice(0, 5).map((x) => ({ path: x.path, snippet: '' }));
        }
        if (name === 'memory_get') return { path: args.path, content: notes.find((x) => x.path === args.path)?.text ?? '' };
        throw new Error(`fake server has no ${name}`);
      },
    },
    liveNotes: () => notes.map((x) => ({ path: x.path, text: x.text })),
    drop: (test) => { for (let i = notes.length - 1; i >= 0; i -= 1) if (test(notes[i])) notes.splice(i, 1); },
  };
}

test('an agent that gives every fact a key ends with one live note per fact and no outdated note; one that gives none gets no protection', async () => {
  const s = buildScenario(2);
  const keyed = fakeKeyServer();
  const a = await runRotSim({ scenario: s, client: keyed.client, liveNotes: keyed.liveNotes, policy: 'follows' });
  const factEvents = s.events.filter((e) => e.kind !== 'transient').length;
  assert.equal(a.liveNotes, 100 + 150, 'one note per fact, and every one-off note');
  assert.equal(a.redundantLiveNotes, 0);
  assert.equal(a.outdatedLiveNotes, 0);
  assert.equal(a.informationLoss, 0);
  assert.equal(a.replaced, factEvents - 100);
  const loose = fakeKeyServer();
  const b = await runRotSim({ scenario: s, client: loose.client, liveNotes: loose.liveNotes, policy: 'ignores' });
  assert.equal(b.liveNotes, s.events.length, 'with no key nothing is replaced');
  assert.equal(b.replaced, 0);
});

test('maintenance runs after the last event and before the store is measured, so what it removed is not counted as live', async () => {
  const s = buildScenario(2);
  const fake = fakeKeyServer();
  const oneOff = (x) => /^(Today I am|Remember to ask)/.test(x.text);
  const r = await runRotSim({
    scenario: s,
    client: fake.client,
    liveNotes: fake.liveNotes,
    policy: 'follows',
    maintenance: async () => {
      const before = fake.liveNotes().length;
      fake.drop(oneOff);
      return { archived: before - fake.liveNotes().length };
    },
  });
  assert.equal(r.liveBeforeMaintenance, 250);
  assert.equal(r.maintenance.archived, 150);
  assert.equal(r.liveNotes, 100, 'only the 100 fact notes are live in the end');
  assert.equal(r.transientLiveNotes, 0);
  assert.equal(r.growth.at(-1).live, 250, 'growth is recorded before maintenance, as the checkpoints of the run');
});
