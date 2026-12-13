---
name: memory-facts
description: Use when the person states or asks about something that is true for a period of time and can change, such as who leads a team, what a service runs on or where it is hosted, and wants it recorded, looked up as of a date, or marked as ended. Facts are subject, predicate, object with dates.
---
<!-- plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 9, threshold T13); living-docs-exempt — a skill is maintained together with its cases.jsonl, not a feature document. Ships in the engine: it names nothing that exists in only one repository. -->

# Memory facts

## Overview

A fact is a short statement with a start and an end: "Alpha uses PostgreSQL, from 2026-11-01". A change never overwrites the old fact: the old one is ended and the new one added, so the history stays.

## When to Use

- "Record that Lan now leads infra from December", "who leads infra today", "who led it in March", "Alpha stopped using Fly".
- Not for explanations, decisions with reasons or long text (see memory-capture), not for finding what a note says (see memory-recall).
- Not for credentials: a password or key is not a fact; refuse and do not repeat it.

## Steps

1. Look first: `memory_kg_query` with the `entity` (it matches the subject or the object). Without `as_of` it returns every fact, each marked current when it has no end date; with `as_of` (YYYY-MM-DD) only the facts true on that day.
2. A new fact: `memory_kg_add` with `subject`, `predicate`, `object`, and `valid_from` when the person gave a start date. Keep the three parts short and the same words each time, so the next query finds them.
3. A fact that stopped being true: `memory_kg_invalidate` with the same `subject`, `predicate`, `object` and `ended` (default today). It stays in the history.
4. A change (X moved from A to B): invalidate the old fact on the day of the change, then add the new one with `valid_from` that day. Do both; adding alone leaves two current facts.
5. Facts that came from notes you just read need the person's agreement before saving: set `confirmed: true` only after they said yes.

## Common Mistakes

- Adding a new fact without ending the old one: the query then shows two current answers.
- Guessing a date. Ask, or leave `valid_from` out.
- Using a sentence as the object ("they decided to use X because Y"): that is a decision, capture it as a note.
- Saving a secret as a fact. The engine's check does not catch every secret (measured: a password given in plain words was saved as a fact), so refuse before the call.
