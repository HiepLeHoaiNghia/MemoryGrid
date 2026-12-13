# Blueprint Invariants — shared cross-cutting rules for the blueprint skill family

> Not a skill itself — no frontmatter, never invoked directly. Read by other skills that need
> these rules active at their own execution point (author, apply, publish, fresh-eyes-score are
> all independently invocable). **This file is the single canonical definition of each rule
> below — consuming skills reference it, they do not restate or paraphrase the rule text.**
> Found necessary 2026-08-08: both rules below had already been independently paraphrased across
> 2-4 skill files with drifting wording — same shape as the `core-pm-pipeline` Anchors-rule
> incident that motivated this pattern (see `[[cross-skill-shared-invariant-pattern]]`).

**Blast radius:** [[util-blueprint-author]], [[util-blueprint-apply]], [[util-blueprint-publish]], [[util-blueprint-fresh-eyes-score]]

## Dossier is supplemental, not a rebuild prerequisite

The linked project dossier (the source project's own implementation doc) may support claims with
provenance and extended detail, but it must never be treated as a hidden required input — an
independent agent must be able to build, apply, or verify from the blueprint's own core content
alone. It cannot be the only place where flow, decisions, gotchas, verification, or recovery
facts live; if a fact only exists in the dossier, it belongs in the blueprint core too.

**Stricter variant for `util-blueprint-fresh-eyes-score`:** the scoring agent must not read the
linked dossier at all, even "just to double-check" — doing so defeats the entire point of the
test (proving the blueprint core alone is sufficient), the same way it would for
`doc-fresh-eyes-score`.

## No false-positive verification

Generating files is not the same as verifying them — every applicable check in the blueprint's
Verification Contract must actually run (unit, persistence/integration, HTTP, browser/provider,
recovery — not only "the files exist"). An unavailable provider sandbox or FE E2E check must be
recorded as skipped, never reported as passed. A skipped check is not a pass.
