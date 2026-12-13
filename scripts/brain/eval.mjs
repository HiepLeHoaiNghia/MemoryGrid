// plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 4, approved: APPROVE: build ms-261203-brain-presets): the measurement of a feature, as the feature declares it.
//
// A feature may declare `eval`: how it is measured (`kind`, `cases`), the `threshold` fixed before the first run (`value`, `set_at`) and a baseline. `runEval` runs the measurement N times,
// compares the mean with the threshold, and appends one line to `evals.jsonl` beside the feature.yaml, a log that only grows and keeps the runs that failed. The threshold is locked: a
// threshold dated after the first line of the log, or with another value than that line, is refused, so a threshold cannot be tuned after the result was seen.
// Higher is better: a run passes when the mean is not below the threshold and no run failed. kind `command`: `cases` is a shell command, run in the feature's base folder, whose last
// output line is a number (or {"value": number}). kind `contract`: `cases` is a backend module for the memory conformance suite; the value is passed / total. kind `skill`: not supported yet.
// Nothing is run unless the caller says so: the plan of a run is returned (the command and the threshold) for the person to approve.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const LEDGER = 'evals.jsonl';
const MAX_RUNS = 100;

export const ledgerPath = (feature) => path.join(feature.dir, LEDGER);

export function readLedger(feature) {
  const file = ledgerPath(feature);
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** Mean, sample standard deviation and a 95% interval (normal approximation) of the numbers; the interval is null for fewer than two. */
export function summarize(values) {
  const n = values.length;
  if (n === 0) return { mean: null, sd: null, ci95: null };
  const mean = values.reduce((a, b) => a + b, 0) / n;
  if (n === 1) return { mean, sd: null, ci95: null };
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  const half = (1.96 * sd) / Math.sqrt(n);
  return { mean, sd, ci95: [mean - half, mean + half] };
}

/** A line of output as a number: `12.5`, or JSON with a numeric `value`. Null when it is neither. */
export function numberOf(line) {
  const text = String(line ?? '').trim();
  if (text === '') return null;
  const direct = Number(text);
  if (Number.isFinite(direct)) return direct;
  try {
    const value = JSON.parse(text)?.value;
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function oneRun(feature, root) {
  const { kind, cases } = feature.eval;
  if (kind === 'command') {
    const r = spawnSync('/bin/sh', ['-c', cases], { cwd: feature.base, encoding: 'utf8', timeout: 120_000 });
    if (r.error || r.status !== 0) return { error: r.error ? String(r.error.message) : `exit ${r.status}` };
    const value = numberOf(r.stdout.trim().split('\n').filter(Boolean).pop());
    return value === null ? { error: 'the last output line is not a number' } : { value };
  }
  const r = spawnSync(process.execPath, ['--no-warnings', path.join(root, 'scripts', 'memory-core', 'conformance', 'run.mjs'), '--backend', path.resolve(feature.base, cases)], { encoding: 'utf8', timeout: 300_000 });
  const m = /(\d+)\/(\d+) passed/.exec(r.stdout || '');
  return m && Number(m[2]) > 0 ? { value: Number(m[1]) / Number(m[2]) } : { error: 'no "x/y passed" line from the conformance suite' };
}

/**
 * Plans, and with `run: true` performs, the measurement of one feature. Returns { ok, refused (text or null), plan, entry (when run), verdict }.
 * `now` is a function returning a Date (a test seam). It throws nothing for a refusal: `refused` says why and nothing was run or written.
 */
export function runEval({ feature, root, run = false, runs = 5, now = () => new Date() }) {
  const e = feature.eval;
  if (!e) return { ok: false, refused: `feature "${feature.id}" declares no eval`, plan: null };
  if (e.kind === 'skill') return { ok: false, refused: 'eval kind "skill" is not supported yet', plan: null };
  if (!['command', 'contract'].includes(e.kind)) return { ok: false, refused: `eval kind "${e.kind}" is not supported`, plan: null };
  if (!e.cases) return { ok: false, refused: `feature "${feature.id}" has an eval with no "cases" (the command, or the backend module)`, plan: null };
  if (typeof e.threshold.value !== 'number') return { ok: false, refused: `threshold.value must be a number to be compared with a measurement (got ${JSON.stringify(e.threshold.value)})`, plan: null };
  if (!Number.isInteger(runs) || runs < 1 || runs > MAX_RUNS) return { ok: false, refused: `--runs must be a whole number from 1 to ${MAX_RUNS}`, plan: null };
  const plan = { feature: feature.id, kind: e.kind, command: e.kind === 'command' ? e.cases : `memory conformance suite on ${e.cases}`, cwd: feature.base, runs, threshold: e.threshold };
  const ledger = readLedger(feature);
  const first = ledger[0];
  if (first && e.threshold.set_at && Date.parse(e.threshold.set_at) > Date.parse(first.ts)) return { ok: false, refused: `threshold.set_at (${e.threshold.set_at}) is later than the first measurement (${first.ts}): a threshold cannot be set after a result was seen`, plan };
  if (first && first.threshold.value !== e.threshold.value) return { ok: false, refused: `threshold.value is ${e.threshold.value}, the first measurement used ${first.threshold.value}: a threshold cannot be changed after a result was seen`, plan };
  if (Date.parse(e.threshold.set_at) > now().getTime()) return { ok: false, refused: `threshold.set_at (${e.threshold.set_at}) is in the future`, plan };
  if (!run) return { ok: true, refused: null, plan, entry: null, verdict: null };

  const values = [];
  const failures = [];
  for (let i = 0; i < runs; i += 1) {
    const r = oneRun(feature, root);
    if ('value' in r) values.push(r.value);
    else failures.push(r.error);
  }
  const { mean, sd, ci95 } = summarize(values);
  const pass = failures.length === 0 && values.length > 0 && mean >= e.threshold.value;
  const entry = { ts: now().toISOString(), id: feature.id, kind: e.kind, runs, valid: values.length, errors: failures.length, ...(failures.length ? { failures: [...new Set(failures)] } : {}), values, mean, sd, ci95, threshold: { value: e.threshold.value, set_at: e.threshold.set_at }, pass };
  fs.appendFileSync(ledgerPath(feature), `${JSON.stringify(entry)}\n`);
  return { ok: pass, refused: null, plan, entry, verdict: pass ? 'pass' : 'fail' };
}

/** Does a stable feature have the evidence it needs: at least one passing line in its log with at least 5 valid runs? */
export const hasStableEvidence = (feature) => readLedger(feature).some((l) => l.pass && l.valid >= 5);
