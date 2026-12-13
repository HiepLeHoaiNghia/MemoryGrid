---
name: vault-advisor
description: Use when someone wants to set up, change or check which folders MemoryGrid remembers and searches (vaults.yaml), asks how to organise their notes, why notes are not found, why vector search is off, or whether to split notes across folders or vaults.
---

# Vault advisor

## Overview

MemoryGrid searches the folders a person declares (vaults) and nothing else. The person decides how their notes are stored; this skill helps them declare it correctly and then proves it with `mg memory status`. It only calls `mg` commands, so it works with any agent. Reply in the person's language.

## When to Use

- "Where do I put my notes?", "add another folder", "why can't it find my note", "why is vector search off".
- Not for writing notes (use `mg knowledge`, `mg learned`) or for changing how search ranks.

## Steps

1. **Ask first:** what do you keep (notes, project docs, journal), where on disk, and should an agent be allowed to write into it? One short question at a time.
2. **Look, read-only:** run `mg memory status`. Read it aloud in plain words: files indexed, files hidden by `.gitignore`, files over the size limit, whether vector search is on and why not.
3. **Recommend the smallest setup that fits:**
   - **One vault, folders inside it** for topics. Folders are free; they need no declaration.
   - **A second vault only** for a different place on disk, a different permission (`mode: read`: searched, never written), or a folder that should skip vector search (`semantic: off`).
   - `include:` / `exclude:` (folder prefixes) to leave out folders that are not notes.
   - Notes must be `.md` files under 1 MB; other file types are not indexed.
4. **Preview, never write silently:** `mg memory init --into <folder> --dry-run` (add `--preset developer` for the owner's layout, or `--preset-file <their own>`). Show the text it would write and ask for a yes.
5. **Write only after a yes:** `mg memory init ...` without `--dry-run`. It never overwrites an existing `vaults.yaml`; if one exists, edit it together with the person instead.
6. **Prove it:** run `mg memory status` again and one real search for a phrase they know is in a note.

## Search settings (explain, don't guess)

- Keyword search always works. Vector search needs Ollama running and a model pulled (`bge-m3`, about 1.2 GB).
- `search.mode`: `hybrid` (default; finds the most answers in the top ten), `keyword`, or `semantic` (puts the best note first more often).
- A model other than the four measured ones (`bge-m3`, `granite-embedding:278m`, `snowflake-arctic-embed2`, `embeddinggemma`) needs `search.min_score`; say plainly that the floor is theirs and not measured.

## Anti-Patterns

- Creating many vaults to organise topics (folders do that for free).
- Writing `vaults.yaml` by hand over an existing one, or without the person's yes.
- Promising vector search before `mg memory status` says it is on.
- Pointing a vault at a folder that holds secrets or other people's data: ask first.
