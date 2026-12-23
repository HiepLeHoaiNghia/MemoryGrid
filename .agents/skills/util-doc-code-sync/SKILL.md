---
user-invocable: false
name: util-doc-code-sync
description: Document an undocumented repo or feature from its real code, in any repo and language. Three modes — survey (map a whole repo into bounded contexts and a ranked doc queue, fan-out read-only scouts), init (write one feature.md for one feature), audit (check an existing feature.md for drift since its freshness stamp). Every claim is tied to file:line and tagged verified/inferred; the repo's own template and conventions are resolved at run time, never assumed.
when_to_use: User wants docs created for a repo or feature that has none, wants to understand an unfamiliar repo before changing it, or wants to know whether an existing feature.md still matches the code — e.g. "tạo doc cho repo này", "khám phá toàn bộ repo để nắm context", "doc này còn đúng với code không", "audit feature.md".
version: v2 — survey mode + Step 0 context resolution added 2026-10-06 (first dogfood on one real service repo). init/audit semantics unchanged from v1.
tags: [docs, codegraph, freshness-stamp, feature-doc, survey, repo-agnostic]
canonical: true
---

# util-doc-code-sync

Ground every sentence of a doc in code that was actually read. Never write from a feature's name,
from an older doc, or from memory.

**Repo-agnostic rule.** Nothing in this skill names a repo, a language, a framework or a fixed
path. Everything that differs between repos is resolved in Step 0 and recorded in the report. An
example in this file is labelled `e.g.` and is never a default.

**Scope.** Prose docs under the repo's feature-doc location. Does NOT write FE-handoff API docs
(`util-fe-api-doc`), reconcile plan status (`util-sync-task`), or review diffs (`layered-review`).

## Step 0 — Resolve context (all modes, once per run)

Resolve these seven items, in this order, and print them in the report header. If one cannot be
resolved, say so and ask — never invent it.

| # | Item | Resolve by (first hit wins) |
|---|---|---|
| 1 | Repo root | Explicit path from the user, else the git root of the working directory. In a worktree, use the worktree path |
| 2 | Doc template | (a) the repo's `mg.config.yaml` → `docTypes.feature-doc.template`; (b) a template file the repo already ships (look for `*feature*template*` under its docs dir, or one named in its `AGENTS.md` / `CLAUDE.md` / docs README); (c) the built-in `feature-doc.template.md` shipped with this tool. Never copy section names from another repo's docs |
| 3 | Doc location | The convention in the repo's docs README or the paths of its existing docs. None found → write `⚠️ decision required` in the report, do not create a directory scheme |
| 4 | Language and style | What the repo's agent-instruction files and existing docs use. Chat language never decides this |
| 5 | Trap register | A file the repo already keeps for known quirks (name varies, e.g. an "intentional exceptions" rule, a KNOWN_ISSUES file, an ADR directory). None found → traps go into the doc's own Decisions / Tech Debt section; do not create a new register unless asked |
| 6 | Existing docs | List them with last-commit date. Anything older than the code it describes is a stale-doc candidate, not evidence |
| 7 | Exploration tier | See below |

**Exploration tier — use the highest available, record which one.**

- **Tier A:** a code-graph tool (e.g. `codegraph_explore`). Always pass the repo/worktree root explicitly; omitting it can silently answer from the wrong checkout.
- **Tier B:** no graph tool. Use text search plus reading entry points. Every claim needs a second read from a different entry point before it is written as fact.
- **Optional enrichers** (never required, never a dependency): a structural indexer such as Repowise for hotspots, dead code and doc drift. Run it only on a scratch clone, with every editor/agent/git-hook auto-setup flag turned off, and never write to the user's global agent config. Check its licence before suggesting wider use.

## Claim discipline (all modes)

1. Every factual claim carries `file:line`. A claim without one is written `not verified`.
2. Tag each claim `verified` (read the cited line) or `inferred` (derived, not observed). An `inferred` claim is never written into a doc as fact; it becomes a `⚠️ <ROLE> decision required` marker or a Tech Debt row.
3. **Second-source rule for cross-cutting behaviour** — time zones, money amounts, auth, rounding, soft-delete, defaults. Confirm from a second code path that is not the one that made the claim. Real case (first dogfood): a draft said a request header converted every date range; a second reader found only one of the two paths did.
4. Old docs and comments are leads, not evidence. When a doc contradicts code, record both locations as a stale-doc finding; never silently pick one.
5. A rationale is written only if a person or ticket states it. Otherwise write `rationale not recorded`.

## Mode: survey

Use for a repo with few or no docs, or before a large change. Output is a map and a ranked queue,
not finished docs. Every step below is mandatory except where marked.

**S1 — Inventory (cheap, deterministic).** From manifests and config, list: entry points
(servers, CLIs, workers), data models/tables, route or command declarations, scheduled/async jobs
with their literal schedules, feature flags and config keys with defaults, external integrations,
test directories. Use the repo's own build files to find them; do not assume a framework.

**S2 — Partition into bounded contexts.** Group by business noun, not by folder: a context owns at
least one entity and at least one entry point. Aim for 4–8. Shared plumbing (auth, config, jobs)
may form one `platform` context. Record which files each context owns.

**S3 — Fan out read-only scouts, one per context.** Use the brief in
`references/survey-scout-brief.md`, filled with the Step 0 results. Rules:
- The brief is self-contained — a scout has none of this conversation.
- Scouts are read-only: no edits, builds, tests or installs.
- If the host has parallel subagents, run up to six at once; otherwise run sequentially. Never run more than the host allows.
- Ask for a fixed report shape (the brief defines it) so S4 can merge mechanically.

**S4 — Merge and challenge.**
- Build one comparison table for every concept implemented more than once (e.g. one metric computed in several places with different inputs). Differences are findings.
- Resolve any contradiction between two scouts by re-reading the cited lines yourself.
- **Spot-check at least five of the highest-risk claims** (money, time, auth, state transitions, deletion) by reading the cited `file:line` directly. A scout's confidence is not evidence.
- Drop or downgrade any claim that fails the check, and say so.

**S5 — Output.** One survey report, kept with the plan's reports (not committed unless the repo's
rules allow it), containing:

| Section | Content |
|---|---|
| Header | Step 0 results, exploration tier, tools used, wall-clock, number of scouts |
| Context map | context → owned files → entities → entry points → jobs |
| Doc queue | ranked by the current task's needs first, then by money/state risk; each row names the proposed doc path |
| Traps | what looks wrong but likely must stay, with `file:line` |
| Stale docs | existing doc location vs code location |
| Not verified | everything a scout or you could not confirm |

**S6 — Hand off to `init`.** Write docs in queue order, one `init` per context, each citing the
survey rows it used. Do not write docs for contexts the task does not need before the user asks.

## Mode: init

Use when one feature or context has no doc yet.

1. Resolve the target (symbol, class, or module path) and confirm it exists. Run Step 0 if not already done this session.
2. Explore with the Step 0 tier. Gather callers, siblings, whether it is reached from a scheduled job or only synchronously, and every config key or flag the code reads.
3. Create the file from the Step 0 template. Use `mg doc scaffold <path> --title=<t> --ticket=<id>` only when the template is configured through `mg.config.yaml` or the repo is the MemoryGrid vault; otherwise copy the resolved template. Never hand-write the section skeleton.
4. Fill the Core sections from what step 2 found, applying the claim discipline above.
5. Flag, don't guess, anything the tools could not resolve: an ambiguous placement, a config flag whose meaning the code alone does not show. Use the template's own decision marker.
6. Stamp it with the current `HEAD` short SHA and date, **in the one position the resolved template puts its stamp line** (e.g. last line after the changelog). Observed: `mg doc scaffold` writes a real stamp just under the title AND keeps the template's own placeholder stamp at the end, so the file has two. After scaffolding, put the real value in the template's position, delete the other, then re-read the first and last ten lines to confirm exactly one stamp line and no `{{...}}` left. Also fill the ticket field if the template has one; `mg` leaves its placeholder.
7. Report what was created, what was flagged, what returned zero evidence, and which tier was used.

## Mode: audit

Use when the doc already has a freshness stamp (`Verified against code as of: <commit>@<date>`).

1. Read the stamp. None → report `UNSTAMPED` and **stop**: the whole answer is the `UNSTAMPED` status, why (no stamp means no commit to triage from), and that adding a first stamp is a separate edit the user can ask for. Do not compare the doc with the code, do not say what the code contains, and do not give `PASS`, `STALE` or `UNVERIFIED`, even when the code is in front of you. Reason: without a stamped commit nothing can be triaged, and a comparison given anyway reads as an audit verdict that was never earned. Adding a first stamp is a deliberate edit, not part of this mode.
2. Cheap triage: `git log <stamped-commit>..HEAD -- <code paths the doc describes>`. Zero commits → `PASS`, no further check.
3. Code changed → re-verify each specific claim against the code (a formula, a field, a rule), not a blanket scan.
4. Report `PASS` (refresh the stamp), `STALE` (name the sentence and what the code says; do not auto-edit prose), or `UNVERIFIED` for a claim whose code path was never identified.

## Boundaries

- Never commit, push, or open a PR on your own. Docs may be proposed as their own PR; the user decides.
- Never change the user's global agent config, hooks or git hooks. Optional tools run on a scratch clone.
- Never leave tool artifacts in the target repo's commit. `mg plan verify` / `mg doc verify` write `*-verify.json` under `.MemoryGrid/mg-cli/` inside the target repo. Whether that is ignored depends on the machine (observed: ignored by a global gitignore on one machine, so not a problem there). Before finishing, run `git status --short` in the target repo; if `.MemoryGrid/` (or a `mg.config.yaml` the user wanted local) shows up as untracked, add it to `.git/info/exclude`, not to a tracked `.gitignore` unless asked, and report that you did so.
- Do not create new doc conventions, directories, registers or templates. Reuse what Step 0 found.
- Cost is not measured in v2. State the number of scouts and the wall-clock in the report so the user can judge.

## Known limitations

- **Survey is LLM-based, not deterministic.** Two runs may partition contexts differently. S4's spot-check is the guard, not a guarantee.
- **`audit` checks drift of claims the doc already makes, not claims it omits.**
- **File-level stamp, not line-level.** A change unrelated to any claim still triggers a re-verify.
- **`init` cannot see intent.** A threshold's reason is `rationale not recorded`, not a guess.
- **Dogfooded once** (one service repo, six contexts). Stays `canonical: true` until a second, differently-shaped repo has run it.

## Related

`util-fe-api-doc` — FE-facing `*-api.md`. `util-sync-task` — plan status vs git/PR. `layered-review`
`docs-impact` — doc-to-doc impact on a diff; the cheap-first pattern `audit` mirrors.
`knowledge/ai-engineering/repowise-evaluation.md`, `openwiki-evaluation.md` — what the optional
enrichers do and do not give.
