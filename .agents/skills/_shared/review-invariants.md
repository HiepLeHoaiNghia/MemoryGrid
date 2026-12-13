# Review Invariants — shared cross-cutting rules for review/debate skills

> Not a skill itself — no frontmatter, never invoked directly. Read by other skills that need
> these rules active at their own execution point, regardless of how they were invoked
> (`/review`, `/council <topic>`, or from inside `core-pm-pipeline`'s steps 6/8/10). **This file
> is the single canonical definition of each rule below — consuming skills reference it, they do
> not restate or paraphrase the rule text.** Found necessary 2026-08-08: the Anchors rule was
> independently paraphrased into 3 skill files (`core-pm-pipeline`, `core-peer-review`,
> `core-council`) with 3 different wordings — exactly the drift risk this file exists to prevent.

<!-- living-docs-exempt — batched fix, docs updated separately in same plan -->
> `core-peer-review` archived 2026-08-28 (`plans/260828-archive-core-peer-review/`, near-zero real
> usage). **Updated 2026-09-02** (`plans/260902-single-review-pipeline/`): the real mechanism is now
> `layered-review` at **step 10 only** — step 8's checkpoint review was removed (121 of 174 plans
> since 2026-08-08 met its trigger condition, while the repo held 7 `review-decision.json` files and
> zero `layered-review` artifacts — a rule nothing enforced). `layered-review` is a Skill and must
> run from the **main session**: `~/.claude/agents/code-reviewer.md` declares no `Skill` tool, so a
> subagent cannot invoke it or its `code-review`/`frontend-review`/`backend-review` sub-workers.
> Maker≠Checker still holds — `layered-review` dispatches those sub-workers in fresh contexts.

**Blast radius:** [[core-pm-pipeline]], [[core-council]]

## Anchors rule

A checkpoint or revise-loop review may only ask the builder/planner to fix their work to satisfy
the requirement or living doc — it must **never** loosen or rewrite the requirement itself to
force a pass. Disagreement with the requirement itself is a business-logic-ambiguity case, not a
review-quality case — route it to escalation (or the PM directly, if not running inside a
pipeline with a formal escalation step), never resolve it unilaterally.
- *Example:* "Implementation missed a null-check required by spec" → review-quality (builder fixes code); "Spec requirement contradicts product policy" → business-logic-ambiguity (escalate to PM/user, do not relax spec).

<!-- living-docs-exempt — batched fix, docs updated separately in same plan -->
Applies at: `core-pm-pipeline` steps 6 (plan review), 8 (checkpoint review), 10 (final review) —
and identically when `layered-review` (the single review pipeline since 2026-09-02) or `core-council`
are invoked standalone (`/council`), since the reviewer's obligation not to weaken a requirement doesn't depend on which
flow invoked it.
