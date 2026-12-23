# Survey scout brief (template)

Fill every `{{...}}` from Step 0 and the S2 partition, then send one copy per context. A scout has
no access to the conversation: anything it needs must be in the brief.

---

## Goal

Map ONE bounded context of the repository `{{repo name}}` for a documentation effort. READ-ONLY:
do not edit, build, run tests or install anything.

## Where to read

- Repo/worktree root: `{{absolute root}}` — pass this explicitly to any code-graph tool.
- Exploration tier: `{{A: code-graph tool name | B: text search only}}`.
- Files this context owns (start here, follow calls outside if needed): `{{file list or globs}}`.
- Existing docs that may be stale: `{{paths with last-commit date}}`.
- Known-quirks file for this repo: `{{path or "none"}}`.

## Domain, in one paragraph

`{{what the product does and who the actors are, from the repo's own README/docs}}`

## Questions (answer all; write `not found` rather than skipping)

1. **Entities and lifecycle.** Each state/enum value; what sets each transition, with which timestamp or flag; who triggers it (request, job, event, manual).
2. **Calculations.** Every place a number the business cares about is computed (money, totals, counts, scores): function, input columns, date/filter columns, status filters, formula. If the same concept is computed more than once, give a comparison table.
3. **Entry points.** Routes, commands, consumers: path, auth/role required, request/response model. Mark duplicate versions of the same operation (e.g. an old and a new API).
4. **Async and scheduled work.** Name, literal schedule or trigger, queue, what it mutates, failure/retry behaviour.
5. **Configuration and flags.** Name, default, where read, what changes.
6. **External integrations.** Which service, what is sent, what is stored from the reply.
7. **Cross-cutting behaviour that touches this context.** Time zones and clocks, rounding and number types, soft delete, auth/role checks, idempotency, locking.
8. **Duplicated logic.** Copies, "v1/v2" twins, parallel implementations; which one is live under default config.
9. **Tests.** What is covered and what money-moving or state-changing paths have no test. Name test files.
10. **Traps.** Behaviour that looks wrong but probably must stay; races; swallowed errors; dead branches.
11. **Stale docs.** For each existing doc claim contradicted by code: doc `file:line` vs code `file:line`.
12. **Not verified.** Everything you could not confirm, and why.

## Claim rules (non-negotiable)

- Every claim has `file:line`. No line → write `not verified`.
- Tag each claim `verified` (you read the cited line) or `inferred`. Never present `inferred` as fact.
- Behaviour that spans several paths (time, money, auth): confirm from a second code path before calling it `verified`.
- Old docs and comments are leads, not evidence.
- Write a rationale only if a person or ticket states it; otherwise `rationale not recorded`.
- Do not paste large code. Quote at most a few lines.

## Report shape

Return one structured report with these fields, so the merge step can combine reports mechanically:

```
{
  "context": "<name>",
  "summary": "<≤120 words>",
  "files": [{"path": "", "description": ""}],
  "entities": [{"name": "", "states": [], "transitions": [{"from": "", "to": "", "trigger": "", "evidence": "file:line"}]}],
  "calculations": [{"name": "", "evidence": "file:line", "inputs": "", "filters": "", "formula": "", "duplicates": []}],
  "entry_points": [{"kind": "", "path": "", "auth": "", "evidence": "file:line"}],
  "jobs": [{"name": "", "schedule": "", "mutates": "", "evidence": "file:line"}],
  "config": [{"key": "", "default": "", "evidence": "file:line"}],
  "traps": [{"text": "", "evidence": "file:line", "tag": "verified|inferred"}],
  "stale_docs": [{"doc": "file:line", "code": "file:line", "note": ""}],
  "untested_paths": [""],
  "not_verified": [""]
}
```
