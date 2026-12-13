// plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 1, approved: APPROVE: build ms-261203-brain-presets): the Resolver of a brain.
//
// A brain is the core features (always on), the features of every loaded brain preset (a preset may extend others), and any single feature a person switched on by id; then whatever
// those features require, directly or through others. The union has no duplicates and a stable order (a feature comes after what it requires, ties by id). Every problem is collected
// and returned together; nothing is half-resolved: when `errors` is not empty, `order` is empty.

/** Depth-first walk of a graph given as id -> [ids]; returns the first cycle found as a list of ids ending where it began, or null. */
function findCycle(startIds, edgesOf) {
  const state = new Map(); // id -> 1 (on the stack) | 2 (done)
  const stack = [];
  const visit = (id) => {
    if (state.get(id) === 2) return null;
    if (state.get(id) === 1) return [...stack.slice(stack.indexOf(id)), id];
    state.set(id, 1);
    stack.push(id);
    for (const next of edgesOf(id)) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(id, 2);
    return null;
  };
  for (const id of startIds) {
    const cycle = visit(id);
    if (cycle) return cycle;
  }
  return null;
}

/**
 * features: the Registry's list; presets: the list of brain presets; loaded: preset ids to load; enable: single feature ids to switch on.
 * Returns { ok, errors [string], order [feature id], features [feature] (in order), coreIds [id] }.
 */
export function resolveBrain({ features, presets, loaded = [], enable = [] }) {
  const errors = [];
  const featureById = new Map(features.map((f) => [f.id, f]));
  const presetById = new Map(presets.map((p) => [p.id, p]));
  const wanted = new Set();
  const coreIds = features.filter((f) => f.scope === 'core').map((f) => f.id).sort();
  for (const id of coreIds) wanted.add(id);

  // presets, with `extends`
  const seenPresets = new Set();
  const extendsCycle = findCycle(loaded.filter((id) => presetById.has(id)), (id) => (presetById.get(id)?.extends || []).filter((e) => presetById.has(e)));
  if (extendsCycle) errors.push(`brain presets extend each other in a circle: ${extendsCycle.join(' -> ')}`);
  else {
    const take = (id, from) => {
      if (seenPresets.has(id)) return;
      seenPresets.add(id);
      const preset = presetById.get(id);
      if (!preset) {
        errors.push(from ? `brain preset "${from}" extends "${id}", which does not exist` : `brain preset "${id}" does not exist`);
        return;
      }
      for (const parent of preset.extends) take(parent, id);
      for (const fid of preset.features) {
        if (!featureById.has(fid)) errors.push(`brain preset "${id}" holds feature "${fid}", which does not exist`);
        else wanted.add(fid);
      }
    };
    for (const id of loaded) take(id, null);
  }
  for (const id of enable) {
    if (!featureById.has(id)) errors.push(`feature "${id}" was asked for and does not exist`);
    else wanted.add(id);
  }

  // what they require
  const requiresOf = (id) => featureById.get(id)?.requires || [];
  const requireCycle = findCycle([...wanted].filter((id) => featureById.has(id)), (id) => requiresOf(id).filter((r) => featureById.has(r)));
  if (requireCycle) errors.push(`features require each other in a circle: ${requireCycle.join(' -> ')}`);
  const included = new Set();
  const include = (id) => {
    if (included.has(id) || !featureById.has(id)) return;
    included.add(id);
    for (const r of requiresOf(id)) {
      if (!featureById.has(r)) errors.push(`feature "${id}" requires "${r}", which does not exist`);
      else include(r);
    }
  };
  for (const id of [...wanted].sort()) include(id);
  // a retired feature is listed by the Registry but cannot be loaded: not by a preset, not by id, not as something else requires
  for (const id of [...included].sort()) {
    if (featureById.get(id).status === 'retired') errors.push(`feature "${id}" is retired and cannot be loaded`);
  }

  // two features may not provide the same tool or command
  for (const kind of ['tools', 'commands']) {
    const owner = new Map();
    for (const id of [...included].sort()) {
      for (const name of featureById.get(id).provides[kind]) {
        if (owner.has(name)) errors.push(`features "${owner.get(name)}" and "${id}" both provide the ${kind === 'tools' ? 'tool' : 'command'} "${name}"`);
        else owner.set(name, id);
      }
    }
  }

  if (errors.length) return { ok: false, errors: [...new Set(errors)], order: [], features: [], coreIds };

  // order: a feature after what it requires, ties by id
  const order = [];
  const done = new Set();
  const remaining = new Set(included);
  while (remaining.size) {
    const ready = [...remaining].filter((id) => requiresOf(id).every((r) => done.has(r))).sort();
    // Not reachable while the cycle check above holds; kept so that a failure of that check is an error and not an endless loop.
    if (ready.length === 0) return { ok: false, errors: [`cannot order the features: ${[...remaining].sort().join(', ')} wait for each other`], order: [], features: [], coreIds };
    for (const id of ready) {
      order.push(id);
      done.add(id);
      remaining.delete(id);
    }
  }
  return { ok: true, errors: [], order, features: order.map((id) => featureById.get(id)), coreIds };
}
