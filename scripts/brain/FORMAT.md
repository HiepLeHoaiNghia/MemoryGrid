<!-- plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 22, threshold T47); living-docs-exempt — the format of a shared brain preset, linked from feature.md -->
# Brain preset format, version 1

A **brain preset** is a named set of features. A **feature** is one thing the brain can do (search, review old notes, a skill you wrote). This page says what a preset you share with somebody else looks like, and what the engine does and does not do when it reads one. It is the contract: the engine's own checks (`scripts/brain/schema.mjs`) are written from it, and a file that breaks it is refused with a sentence that names the file and the field.

Version 1 is the first version. A file that names no `schema` is version 1. A file that names a `schema` larger than the engine reads is **refused** ("it needs a newer version of the engine"), never guessed at: a newer file may mean something else.

## The folder you share

```
my-preset/
  brain-preset.yaml          required: the preset itself
  features/
    <feature-id>/
      feature.yaml           required for each feature the preset names that is not in the engine
      feature.md             optional: the page that explains the feature
      ...                    optional: the files that feature.yaml lists under `files`
  NOT-SHIPPED.md             written by the export: which features have only a description
```

A preset names features by id. A feature that the engine already has (a **core** feature) is not shipped: the preset only names it, and the person who imports needs an engine that has it. Everything else the preset needs is in `features/`.

## `brain-preset.yaml`

| field | required | meaning |
|---|---|---|
| `schema` | no | the format version; absent means 1 |
| `id` | yes | 3 to 64 characters: lower-case letters, digits, hyphens; starts and ends with a letter or digit |
| `name` | yes | a short name, at most 80 characters |
| `description` | no | one or two sentences, at most 300 characters |
| `extends` | no | list of preset ids this preset also holds (it holds their features too) |
| `features` | no | list of feature ids |

A field that is not in this table is refused (a typo such as `nmae` must not pass quietly). Presets that extend each other in a circle are refused.

## `feature.yaml`

| field | required | meaning |
|---|---|---|
| `schema` | no | the format version; absent means 1 |
| `id`, `name` | yes | as for a preset (`name` at most 80 characters) |
| `plain` | yes | one plain sentence saying what it does, at most 200 characters |
| `layer` | yes | `core` (part of the engine) or `extra`; a shared feature is `extra` |
| `audience`, `jobs` | no | lists of short texts (who it is for; the jobs it does) |
| `requires` | no | list of feature ids this one needs; a feature that is not there is refused |
| `provides` | no | what it adds: `tools`, `commands`, `hooks`, `skills` (lists of short texts). A tool name of the engine's contract is not allowed |
| `files` | no | relative paths **inside the feature's own folder**: no `..`, no absolute path, no drive letter |
| `implementation` | no | `node` or `rust` |
| `status` | no | `draft`, `measuring`, `stable` or `retired` |
| `eval` | no | how it is measured: `kind`, `threshold` with `value` and `set_at`, optional `cases`, `metric`, `baseline` |

## What the engine does when it imports a folder

1. **Plans first.** Without the explicit apply step it writes nothing and says what would be added and what is refused. The preview carries a fingerprint of the folder; the apply step can be given it and refuses when the folder changed since the person looked.
2. **Reads only.** The folder is read as data. Nothing in it is run, installed or executed: not a hook, not a skill, not a command, not a script. A feature that names a hook, a skill or a command is listed as *named but not installed*.
3. **Refuses**, one sentence each: no `brain-preset.yaml`; a file at the top of the folder other than `brain-preset.yaml`, `NOT-SHIPPED.md` and `features/`; a field that is not in the tables; a `schema` the engine does not read; any symbolic link; a `files` path that leaves the folder, or that names a file the folder does not hold; a feature whose folder is not named by its `id`; a feature that says `layer: core`; a feature that provides a tool of the engine's contract; an `id` that is a core feature, a feature of the MemoryGrid repository, or a feature or preset the person already has (nothing is overwritten silently; a feature or preset of the person's own is replaced only when they say so, and a preset of the repository never); a `requires` or a `features` entry that points at nothing, or an `extends` the person does not have; a circle in `extends` or `requires`; a retired feature; more than 200 files or 5 MB; a declaration (`.yaml`) that is not UTF-8 text.
4. **Writes only under the person's own folder**: `~/.config/memorygrid/features/<id>/` and `~/.config/memorygrid/presets/<id>/`, and a journal in `~/.config/memorygrid/import-journal/`. A file is written as data and never marked executable. Every import keeps a copy of what it replaced, so one undo puts back exactly the bytes that were there and removes what the import added; an import that fails half-way undoes itself.

## What the engine does when it exports a preset

It copies the declarations of the preset, of the presets it extends, of the non-core features they name, and the files those features list. Before anything is written, every file goes through a **leak gate**: a path of the person's home folder, a key or token, and any name on the person's own deny list make the export **refuse** (nothing is written). The deny list is `~/.config/memorygrid/engine-deny-names.txt`, one name per line (`mg brain deny-names` shows and replaces it); with no names on it the export is refused unless the person says they have none. The destination must be a folder that does not exist or is empty. A feature that lists no `files` has only its description to share; the export says so in `NOT-SHIPPED.md`.

## What the format does not give you

- No signature: a folder says who wrote it only in words. Read a preset before you load it.
- No installer of hooks or commands: loading a preset records which features are on and links the skills they name into the skill folders of the agents on the machine (`skill-links.mjs`); an import only copies, and links nothing until the preset is loaded.
- The app never runs a measurement: a feature can declare `eval` (a command, for the person who wrote it, to measure it). Importing does not run it, and the app has no button for it; only `mg features eval <id> --run` in a terminal runs it, as your own act, so read the `eval` of a feature you imported before you do.
