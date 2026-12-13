// plan-exempt — plans/261212-two-flaky-tests/plan.md (Phase 1, T261): the counter of `T250 f`, moved here so `T261` uses the same copy. living-docs-exempt — helper of two tests.
// Counts the file system calls made while `fn` runs. A test that compares two timings of a few milliseconds fails on a loaded CI runner with correct code (it did,
// four times); the number of calls does not depend on load. The wrappers are put back in `finally`, and keep `.native` of `realpathSync`.
import fs from 'node:fs';

const FS_CALLS = ['readFileSync', 'readdirSync', 'statSync', 'lstatSync', 'existsSync', 'openSync', 'realpathSync'];

export function countFsCalls(fn) {
  const original = {};
  let calls = 0;
  for (const name of FS_CALLS) {
    original[name] = fs[name];
    const wrapper = (...args) => { calls += 1; return original[name](...args); };
    Object.assign(wrapper, original[name]);
    fs[name] = wrapper;
  }
  try { fn(); } finally { for (const name of FS_CALLS) fs[name] = original[name]; }
  return calls;
}
