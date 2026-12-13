---
name: memory-recall
description: Use when the person asks what their notes, past decisions or earlier work say, wants to find or reopen a note, asks whether the search is using meaning or only words, or says a note they just changed is not found. Notes live in the vault the memory tools read.
---
<!-- plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 9, threshold T13); living-docs-exempt — a skill is maintained together with its cases.jsonl, not a feature document. Ships in the engine: it names nothing that exists in only one repository. -->

# Memory recall

## Overview

The person's notes are the source of truth for anything about their own work. Search them before answering from memory, read the note before quoting it, and say which note an answer came from.

## When to Use

- "What did we decide about X", "what do my notes say about Y", "find my notes on Z", "open that note again".
- A note was found but cut off, or the person asks about a folder: use the paging and folder parameters below.
- "Is it searching by meaning?" or "I changed a note and it does not show up."
- Not for questions about the world (use your own knowledge or the web), not for code in the open project, not for saving anything (see memory-capture and memory-facts).

## Steps

1. `memory_search` with the person's own words as `query`. Add `path_prefix` when they name a folder. Keep `limit` small (5 to 10).
2. Read the hits: `match` says "words" or "meaning", `coverage` (0 to 1) says how much of the query a hit contains. A low `coverage` with "meaning" is a guess: say so.
3. `memory_get` with the `path` exactly as the search printed it (a vault name first when several vaults exist). A long note comes back in pieces: while `truncated` is true, call again with `offset` set to `next_offset`.
4. Answer from what the notes say and name the path. If nothing relevant came back, say that no note covers it; do not fill the gap from memory and present it as theirs.
5. Search finds nothing for a note changed seconds ago: `memory_reindex` with that `paths`, then search again. To tell whether meaning-based search is on: `memory_capabilities`.

## Common Mistakes

- Answering a question about the person's own decisions from general knowledge without searching.
- Quoting a snippet as if it were the whole note; the snippet is a fragment, read the note.
- Inventing a path. Use only paths a search returned.
- Running `memory_reindex` before every search: the server refreshes by itself.
