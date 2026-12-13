// source-extensions.cjs — one place that answers "what counts as source code", with the ANSWER
// deliberately split by intent instead of collapsed into a single list.
//
// ─── WHY NOT JUST ONE UNION ──────────────────────────────────────────────────────────────────────
//
// Five separate definitions existed and 17 of 25 extensions disagreed between them. The obvious fix
// is one union set, and the plan that led here assumed the union was the safe direction ("gate more,
// never less"). Measuring it said otherwise:
//
//   prefer-codelens-search   would gain 16 extensions, incl. .sh .sql .gradle
//   routing-build-provider   would gain 16, same shape
//
// `prefer-codelens-search` is a BLOCK that redirects a Grep to `codegraph_explore` — and CodeGraph
// does not index shell, SQL or Gradle. Unioning would have blocked searches while sending the caller
// to a tool that cannot answer them. "More gating" is only safer when the gate's remedy applies.
//
// So the sets are named after what each gate actually means. Divergence stays possible, but it has
// to be DECLARED by picking a set — it can no longer happen by five files drifting apart.
//
// plan-exempt — plans/260916-0300-unify-scattered-config-and-hardcoded-constants Phase 4.
// living-docs-exempt — shared lib; the matrix behind it is in that plan's reports/dogfood.md.
'use strict';

const JVM = ['.kt', '.kts', '.java', '.gradle'];
const WEB = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const DYNAMIC = ['.py', '.rb', '.php'];
const SYSTEMS = ['.go', '.rs', '.c', '.cpp', '.h', '.hpp', '.cs', '.swift'];
const SHELL = ['.sh', '.bash', '.zsh'];
const DATA = ['.sql'];

/** Everything this repo treats as program text. Use for "did this change touch code at all". */
const ALL_SOURCE = new Set([...JVM, ...WEB, ...DYNAMIC, ...SYSTEMS, ...SHELL, ...DATA]);

/** What CodeGraph actually indexes — the ONLY correct set for a gate whose remedy is
 *  `codegraph_explore`. Kept exactly as `prefer-codelens-search` and `routing-build-provider`
 *  already had it, so unifying them changes no behaviour. */
const CODEGRAPH_INDEXED = new Set(['.kt', '.java', '.ts', '.tsx', '.js', '.jsx', '.py', '.go', '.rs']);

/** Regex form of CODEGRAPH_INDEXED, for the two checks that match against a pattern string rather
 *  than a resolved filename. Generated from the set so the two forms cannot drift. */
const CODEGRAPH_INDEXED_RE = new RegExp(
  `\\.(${[...CODEGRAPH_INDEXED].map((e) => e.slice(1)).join('|')})$`, 'i'
);

/** `.ext` (with dot), lowercased, or '' when a path has no extension. Accepts a path or a bare
 * extension, with or without the dot. A dotless path used to return its LAST CHARACTER — `.slice(-1)`
 * of lastIndexOf('.') === -1 — so `xd://mcp__…_search` became `.h`, a "C header", and OMP's MCP
 * calls (routed through the `write` tool) were gated as code edits (2026-09-25).
 * plan-exempt — normalizeExt bug fix, user-requested 2026-09-25.
 * risk-approval: skipped — same user-requested fix. */
function normalizeExt(v) {
  const s = String(v || '').toLowerCase();
  if (!s.includes('/') && !s.includes('.')) return `.${s}`; // bare extension: "ts"
  const base = s.slice(s.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot === -1 ? '' : base.slice(dot);
}

function isSourceExt(v, set = ALL_SOURCE) {
  return set.has(normalizeExt(v));
}

module.exports = {
  JVM, WEB, DYNAMIC, SYSTEMS, SHELL, DATA,
  ALL_SOURCE, CODEGRAPH_INDEXED, CODEGRAPH_INDEXED_RE,
  normalizeExt, isSourceExt,
};
