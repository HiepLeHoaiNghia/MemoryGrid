---
name: memory-capture
description: Use when the person asks to save, remember or write down a decision, a fact, a note or a lesson learned so it is found later, including text that came from notes just read. Writes one markdown note into the vault; never for secrets, reminders or edits of existing files.
---
<!-- plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 9, threshold T13); living-docs-exempt — a skill is maintained together with its cases.jsonl, not a feature document. Ships in the engine: it names nothing that exists in only one repository. -->

# Memory capture

## Overview

A capture is a permanent note in the person's vault. Write it only for something no note already says, only what they asked to keep, and never anything that grants access.

## When to Use

- "Save that we chose X", "remember that Y", "write this down", "keep this lesson".
- Not for a key, token, password or private key: refuse, do not save, do not repeat it back.
- Not for reminders or alarms (a note is not a reminder), not for editing or deleting a note, not for a subject-predicate-object fact with dates (see memory-facts), not for questions (see memory-recall).

## Steps

1. Search first: `memory_search` for the topic and read what it returns. If a note already says it, do not capture again: tell the person which note holds it (or update that note with file tools when you can reach the vault).
2. Pick `kind`: `decision` (something chosen, with the reason), `fact`, `note`, or `lesson`.
3. `memory_capture` with `text`, and a short `title` for decision, fact and note. A lesson is one line and also needs `domain`, `condition` (when it applies), `source` (for example `chat:42`) and `verify` (how to check it still holds). Ask for what is missing; do not make it up.
4. Text that came from notes you just read is copied knowledge: show it to the person and call with `confirmed: true` only after they agreed. Never set `confirmed` on your own.
5. Tell the person the path that came back. If the tool refuses (a secret was detected), say that nothing was saved and why.

## Common Mistakes

- Capturing without searching: the vault fills with copies of one note.
- Saving a pasted key "so it is not lost". The engine's own check knows only some key shapes (measured: GitHub, AWS and OpenAI project keys are refused; a Stripe-style `sk-live-` key and a password in plain words are saved), so the refusal is yours to make, before the call.
- Setting `confirmed: true` to get past a refusal.
- Using capture for a reminder or a to-do list.
