<!-- living-docs-exempt — README of the exported engine repository, not a docs/features doc -->
<p align="left">
  <img src="docs/assets/logo.png" width="68" height="68" alt="MemoryGrid logo: half a brain joined to circuit lines" />
</p>

# MemoryGrid

[![MIT licence](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node 22.16 or newer](https://img.shields.io/badge/node-%3E%3D22.16-3fb950.svg)](#requirements)
[![Test](https://github.com/HiepLeHoaiNghia/MemoryGrid/actions/workflows/test.yml/badge.svg)](https://github.com/HiepLeHoaiNghia/MemoryGrid/actions/workflows/test.yml)

> **A memory for AI coding agents that is a folder of markdown files on your machine.**
> They search and write your own notes through [MCP](https://modelcontextprotocol.io); a fact that changes keeps its old value with an end date; nothing is written unless you or the agent asks. No account, no cloud, no server to run to get started.

<p>
  <a href="#install-under-1-minute"><strong>Install (under 1 minute)</strong></a> &nbsp;·&nbsp;
  <a href="#why-i-built-this">Why</a> &nbsp;·&nbsp;
  <a href="#benchmark">Benchmark</a> &nbsp;·&nbsp;
  <a href="#limits">Limits</a> &nbsp;·&nbsp;
  <a href="docs/progress-log.md">Progress log</a>
</p>

<p>
  <sub>
    <strong>English</strong> &nbsp;·&nbsp;
    <a href="docs/readme/README.vi.md">Tiếng Việt</a> (the first screens, install, benchmark and limits; the full reference is in English)
  </sub>
</p>

Works with **Claude Code** and **omp** (`mg memory connect` was checked against each host's own documentation). For Codex, Cursor, Cline, VS Code and Gemini CLI it prints the common `mcpServers` shape, which is **not checked** against those hosts; any host that runs a stdio command can use it.

![Terminal demo: mg memory sample --use, a Vietnamese search that finds the flour supplier, then a fact that changes from MySQL to PostgreSQL and is asked as of March and as of September](docs/assets/demo.gif)

<sub>Real output of `mg memory sample --use`, `mg memory search "bột mì nhà cung cấp"` (3 of 10 results shown), and `mg memory kg add` and `mg memory kg query --as-of=…`; the typing is replayed. A made-up bakery vault of 46 notes in Vietnamese, keyword search only (no Ollama).</sub>

> **Why I built this:** the memory tools I tried wrote things I had never asked for, and when a fact changed the old one stayed next to the new one. One public audit of another memory tool found that [97.8% of 10,134 stored entries were junk](https://github.com/mem0ai/mem0/issues/4573) (one user, one tool; I do not generalise it). So this one writes only when asked, keeps the history of a fact, and can take back what it saved in passing. I make it and I measured it against Basic Memory; [the benchmark](#benchmark) says where it ties and where it loses.

| Without MemoryGrid | With MemoryGrid |
| --- | --- |
| An agent saves notes you never asked for | It writes only when the agent or you call a write tool (`memory_capture`, `knowledge_create`), only into four folders, after a secret scan |
| A fact changes and the old value sits next to the new one | `memory_kg_add` ends the old value the day before the new one starts; `memory_kg_query` with `as_of` answers "what was true on that day" (10 of 10 test scenarios right) |
| Notes saved in passing pile up | They can be archived after 90 days to `.mg-archive/` and restored byte for byte (`mg memory prune`, `mg memory archive restore`); in a simulation the live notes went from 394 to 128 |
| Search misses a question that does not repeat the page's words | Keywords plus local vectors (`bge-m3` through Ollama): MRR 0.713 on reworded questions against 0.611 for plain BM25 |
| Your notes live in someone's database | Plain `.md` files in a folder you own; the index is derived from them and can be deleted |
| You cannot tell whether search finds your notes | `scripts/memory-eval` reports hit@k and MRR with 95% intervals for your own questions |

## Install (under 1 minute)

Requires **Node.js 22.16 or newer** on macOS or Linux (Windows is untested). The only package installed is `yaml`.

```bash
npm install -g memorygrid
memorygrid setup            # shows what it would do
memorygrid setup --apply    # makes ~/memorygrid-notes, connects the memory server to Claude Code and adds two hooks, for the agents whose command is on your PATH
```

Measured in a clean `node:22.16.0-slim` container (no git, no pnpm): the install took 1.17 s and the first search 0.07 s. To work on the code instead, clone this repository, run `pnpm install --frozen-lockfile` and `pnpm run install:mg`. The steps in detail, with each host, are [below](#install-in-detail).

## What the agent gets

An agent that connects gets eleven tools:

| When the agent wants to | Tool |
| --- | --- |
| find something in your notes without knowing which note holds it | `memory_search`, then `memory_get` to read it |
| save a quick text, as a `decision`, a `fact` or a `note` | `memory_capture` with `kind` (it says when a note already holds the same text) |
| record a fact about someone or something, with dates | `memory_kg_add`, `memory_kg_query`, `memory_kg_invalidate` |
| keep lasting knowledge as a structured note | `knowledge_create`, then `knowledge_verify`; `knowledge_stale` lists notes not updated lately |
| keep a one-line lesson and the condition it applies in | `memory_capture` with `kind: "lesson"` |
| refresh the search index or see its state | `memory_reindex`, `memory_capabilities` |

The same server also offers sixteen **read-only** tools that show what the app's screens show, for an agent that has no shell: `mg_status`, `mg_hygiene`, `mg_consolidate`, `mg_conflicts`, `mg_review`, `mg_dream`, `mg_progress`, `mg_kg_list`, `mg_skills_board`, `mg_skills_results`, `mg_features_list`, `mg_features_show`, `mg_tools_list`, `mg_sources_list`, `mg_source_scopes`, `mg_brain_status`. Each one runs the same `mg … --json` command the screen uses and returns its answer as it is (a long list is paged: pass `limit` and `offset`), so an agent and a person always see the same thing. They change nothing, never return a key, and take no path.

The five of them that look at notes (`mg_hygiene`, `mg_consolidate`, `mg_conflicts`, `mg_review`, `mg_dream`) take an optional `vault`: the name of a vault in `vaults.yaml` (`mg_status` lists them). Without it they look at the first vault of the file that is switched on, whatever its mode, so a vault set to `read` is looked at too. The same is `--vault=<name>` on the matching `mg memory` commands. Commands that write still go only to the first `read-write` vault.

Ten more tools **can change something, and only after a preview**: `mg_review_renew` and `mg_review_undo` (mark old notes as looked at, which changes only their modification date, and put it back), `mg_brain_preset_add`, `mg_brain_preset_remove` and `mg_brain_undo` (turn the features of a preset on or off, and put it back), `mg_import`, `mg_source_map`, `mg_features_add`, `mg_skill_eval` and `mg_progress_add` (see below). Without `apply: true` they only say what would change. With `apply: true` they do it, and only when you have switched on "agents may write": `mg memory agent-write on`, or the switch on the *Agent integration* screen of the app. It is off until you do, and no tool can switch it on. Their arguments are note paths, preset ids, codes and names that match a tight pattern, never free text that could become an option (`mg_progress_add` takes one line of text, and refuses anything that looks like a secret). Be clear about the limit: the switch stops an agent that only has MCP. An agent with a shell can already run `mg … --apply` itself, and still can.

The four newest each have a guard of their own. `mg_import` copies the `.md` and `.txt` files of a folder into the vault (never overwrites, skips anything that looks like a secret), and only from a folder **you** allowed with `mg memory agent-write roots add <folder>`; the list is empty until you add one, the whole disk and your home folder are refused, and a path that leaves the list through `..` or a link is refused. It has no undo command: delete the `imported/<name>` folder it made. `mg_source_map` puts a code under a project of your project registry (`remove: true` takes it out again); without `apply` it shows which project the code is in now; it never creates a registry. `mg_features_add` writes one `feature.yaml` of your own, with a name and a sentence and nothing to run. `mg_skill_eval` measures a skill with a model of Ollama on your machine (no key, no other provider, no command of its own choosing) and writes one report into the vault.

### A progress log for long-running work

A piece of work that takes weeks needs "where are we" more than it needs a note. `mg progress add tripplan in-progress "built level 3"` adds one line to `progress/tripplan/<machine>.md` in your vault; `mg progress list` shows the last line of every project and marks one STALE after 7 days; the MCP tools `mg_progress` and `mg_progress_add` let an agent read and add lines (a preview first, and only while "agents may write" is on). Each computer writes its own file, so a folder shared through git, Dropbox or iCloud never holds a file that two computers edited. The full text (watched folders, which project a line belongs to, the nudge at the end of a turn, the progress screen) is in [docs/progress-log.md](docs/progress-log.md).

When an agent applies one of these changes, the app tells you: a small notice ("Trợ lý vừa gia hạn 2 ghi chú cũ lúc 14:03") with a button to refresh the page you are looking at, which does not change by itself. There is no sound, no focus change and no system notification. The app reads the last changes from `~/.config/memorygrid/agent-writes.jsonl`, which `mg memory agent-write status` also shows.

Your notes stay plain markdown files in a folder you choose. The search index is derived from them and can be deleted at any time. `mg` is a small command that sets this up and lets you see and use the same tools from a shell (`mg memory`, `mg knowledge`, `mg learned`). The agent uses the MCP tools first; the commands are for you to see what is there and to act by hand when you need to.

<!-- features:begin (generated by `mg features notes --write`; do not edit by hand) -->

## Features

The engine is this core: the features below are all of it.

| Feature | What it does |
| --- | --- |
| `engine-agent-hooks` | Hooks for Claude Code and omp: one reminds the agent of notes that match your question, one logs each use of a skill; an installer previews, keeps a copy and removes them byte for byte. |
| `engine-cli` | The mg memory, mg knowledge and mg learned commands (the same code as the MCP tools) and mg setup, which connects your agent in one command. |
| `engine-import` | Copies the .md and .txt files of a folder into your notes after a preview; never overwrites, never changes the source folder, and refuses files that look like secrets. |
| `engine-learn-tool` | An agent reads the source of a tool, asks you to agree, then writes how to use it as a skill in your own vault. |
| `engine-presets` | Lists features, loads or removes a preset with undo, exports a preset to share, imports one somebody shared; an import copies declarations only and never runs or installs anything. |
| `engine-safety-libs` | A write gate, a secret scan and root-folder detection, so every note that is written goes through one gate. |
| `engine-service` | Installs and runs the memory server as a background service that several agents share. |
| `engine-skills` | Three basic skills for the memory tools, a health table for every skill (uses, eval score, worse than the bare model), and a command that measures a skill with your own model. |
| `engine-vault-advisor` | Helps configure the vault folder, arrange notes and find out why a note is not found. |
| `engine-vault-care` | Finds broken links, duplicates, old notes and notes that may disagree, groups near-duplicates, finds recurring topics and asks your own model for a lesson; writes nothing without your say. |
| `memory-core` | A small layer that lets any program search, read and save notes in a folder of Markdown; keyword search is built in and nothing else needs installing. |
| `memory-eval` | Measures whether a way of searching finds the right document for your real questions, and reports every number with a 95% interval so comparisons are fair. |
| `neural-brain-view` | A screen in the desktop app that draws the vault as a map of notes; click or search to zoom in and read the note beside it. |
| `standalone-desktop-app` | A desktop app (macOS, Apple silicon) over the same notes and the same tools: search, facts, hygiene and consolidation of the vault, skills, new notes, and one-click connection of an agent. |

<!-- features:end -->

## What is in this repository, and what is not

In: the memory server (`scripts/memory-core`), the `mg` command, a tool to measure search on your own notes (`scripts/memory-eval`), the "learn" skill (below), three basic skills for the memory tools (`.agents/skills/util-memory-*`), two hooks for Claude Code and omp that you switch on yourself with `mg memory hook add` (one reminds the agent of notes that match your question, one logs which skills it uses), a desktop app for macOS on Apple silicon (`desktop/`; the workflow `.github/workflows/app.yml` builds its `.dmg`), and the tests of all of it.

Not in: policies, or any agent configuration besides the learn skill and the hooks above, which exist only after you run the command. There is no personal data and no project data.

## Requirements

- **Node 22.16 or newer.** Older versions have no built-in SQLite, or one without full-text search; the server and `mg` stop with a one-line message saying so.
- **pnpm 10** only to work on the code from a clone (the version is in `package.json`); installing the package needs only npm. The only package installed is `yaml`.
- macOS or Linux. The author uses it on macOS (Apple silicon). The test workflow (`.github/workflows/test.yml`) runs the tests on Ubuntu and macOS with Node 22.16, the newest 22, and 24, each on its own GitHub-hosted system; the Actions tab shows whether it passed. Windows is not supported and has not been tried.

## Install in detail

1. `npm install -g memorygrid` puts two commands on your PATH, `mg` and `memorygrid` (if another program called `mg` is already there, such as the Mg editor, use the long name; this page writes `mg`).
2. To work on the code instead, clone this repository: `pnpm install --frozen-lockfile`, then `pnpm run install:mg`, which puts `mg` on your PATH and records the checkout (`~/.config/memorygrid/root`).
3. `mg memory init --into <your notes folder>` makes the folder and writes `~/.config/memorygrid/vaults.yaml`. `mg memory status` shows what is indexed and what is not, and why.
4. `mg memory connect` lists the agent hosts. `mg memory connect claude-code` prints the command to run (add `--apply` to run it for you). By default **the agent starts the server itself, one per session: no port is opened and there is no token to set up.** Only Claude Code and omp are checked against the host's own documentation; for the others the command prints the common `mcpServers` shape and says it was not checked.
5. Ask your agent to search your notes. Notes you add or edit while a session runs are found within a few seconds.
6. See what the agent can do, and do it yourself: `mg memory tools` lists the eleven tools and which ones write; `mg memory search <words>`, `mg memory get <path>`, `mg memory capture <text>` and `mg memory kg ...` run the same code the agent's calls run, with the same checks and the same answers (add `--json` for the tool's own output). `get` takes the path as `search` prints it, with the vault's name in front (`notes/projects/x.md`, not `projects/x.md`).

**Or steps 3 and 4 in one command:** `mg setup` shows what it would do; `mg setup --apply` makes the notes folder (`~/memorygrid-notes`, or `--vault <folder>`), connects the memory server to Claude Code and adds the two hooks, for the agents whose command is on your PATH (omp has no command to run: its line is printed). Run it again and nothing changes; `mg setup --remove --apply` takes the hooks and the connection out and never touches your notes.

Optional, for a large vault: one shared service for every session. `pnpm run memory:service:install` runs it, and `mg memory connect <host> --http` points a host at it. It opens a port on `127.0.0.1`, which any program of any user on the machine can reach, so it asks for an access token (created on first start in `~/.config/memorygrid/memory-token`, readable only by you, and printed by reference to its file). On a machine only you use, `MG_MEMORY_AUTH=off` turns the token off.

## The desktop app

A desktop app over the same notes and the same tools, for **macOS on Apple silicon** (Windows and Linux are not built or tried). It is built by `.github/workflows/app.yml` and attached to a release as `MemoryGrid-Engine_<version>_aarch64.dmg`; the SHA-256 of the file is in the release notes. It carries its own Node (an official build, checked against a pinned SHA-256) and the engine scripts, so it needs no Node and no checkout. It listens on `127.0.0.1:4060` only.

1. Download the `.dmg` of a release. Check it: `shasum -a 256 <file>` must print the SHA-256 from the release notes.
2. Open the `.dmg` and drag the app to Applications.
3. **The app is not signed with an Apple Developer ID and is not notarised** (it is ad-hoc signed), so macOS blocks the first start of a downloaded copy. Open it with right-click, **Open**, or remove the quarantine mark once: `xattr -d com.apple.quarantine "/Applications/MemoryGrid Engine.app"`.
4. The first screen asks for your notes folder and checks [Ollama](https://ollama.com) with `bge-m3` (a button runs `ollama pull bge-m3`, about 1.2 GB; the app never installs Ollama itself).

The screens are in English or Vietnamese: the app follows your system language (Vietnamese when it starts with `vi`, English otherwise), and the Status tab has a switch. The tabs: search, map of the notes, facts, hygiene (broken links, exact duplicates, long-untouched notes, and the old notes worth a look first, with "I looked, it still holds" that only changes a file's modification date and can be undone), consolidation (near-duplicate groups; the places where facts or notes may disagree, a difference in values or numbers and not a verdict; and the topics that keep coming back in your notes, for each of which your own model can propose ONE lesson after you have seen the exact text that would be sent), skills (a health table, measuring a skill with your own model, learned skills), features (what this engine has, read only), recent notes, new note, import (copies the `.md` and `.txt` files of a folder into your notes after a preview, never overwriting; the same as `mg memory import <folder>`), connect an agent (also switches on the two hooks, with a preview and a copy of the file first), and status.

To see every tab with something in it before you have notes of your own, `mg memory sample --use` (or the "Xem thử với kho mẫu" block in the status tab) writes a small made-up vault, a bakery with about 45 notes, and adds it to your vaults file as one entry named `sample`; `mg memory sample --drop` removes exactly that entry. It plants what the tabs look for: 3 broken links, 2 pairs of identical notes, old notes, 3 pairs of notes that give different numbers, a fact with two values, a fresh and a stale learned skill, and a folder of 3 notes to try the import on. It never writes into a folder that has other files in it.

A skill can be measured with three kinds of model: Ollama on your machine, any OpenAI-compatible API (a key, kept only in the macOS Keychain), or **a command you type**, such as Claude Code or Codex, which uses its own login and your own plan, so the engine holds no key. `mg skill eval memory-recall --provider=cli --command="claude -p --tools '' --disable-slash-commands --setting-sources '' --strict-mcp-config --no-session-persistence --model haiku" --yes` (the "Đo một kỹ năng" panel has a field for the command and two buttons that fill in a starting point for Claude Code and for Codex). The question goes to the command's standard input (or into a word `{prompt}`), its standard output is the answer, and no shell starts it, so `;`, `&&`, `|`, `$()` and `>` in the command are ordinary characters. A command that fails, prints nothing or takes longer than 180 s is counted as an error, never as a pass; three errors in a row stop the run. Every case is asked twice, so one run of a skill with 12 cases is 24 calls on your plan. The report keeps the name of the program and the number of its words, never the words. A coding agent loads its own settings, skills and memory, so the "without the skill" half is not clean unless you switch those off: the starting-point commands try to, with options each program documents, but they were only checked to be accepted, not to isolate the agent (neither CLI was logged in where they were tried).

Three more tabs are here, the same screens as the author's private app: *tools* (what your brain learned about command-line tools, MCP servers, apps and services, and whether each is on this machine; it never runs an install, it shows the command as text), *source connections* (Backlog, GitHub and a folder: a connection is on only after its check passes, and a key is never stored, only the name of the variable that holds it) and *assistant integration* (read only: which of Claude Code, omp, Codex and Cursor point at your notes, by which hooks, and which layers of the setup are linked; it never shows a key). Each runs a `mg` command group (`mg tools`, `mg source`). Two things to know about the project registry, the file `projects/00-project-registry.md` that says which project a scope belongs to: it lives in **your first read-write vault**, never inside the app (the app folder is signed and is replaced on every update); `mg source discover` works without one (it then says the registry is missing, and every code is new); and `mg source map <source> <scope> <project> --new-project` makes it, or adds the project to it, so that a mistyped project name is refused instead of becoming a new project by itself. The same holds for what `mg source sync-folder <scope> --path=<export folder>` writes (`derived/folder/<scope>/`, one note per exported document): it goes into your first read-write vault, and a command that writes refuses to run when no vault is set up, rather than write into the app. The same rule covers the commands that keep notes: `mg learned add`, `mg knowledge create`, `mg memory capture`, `mg memory kg add` and `mg memory import --apply` refuse when no vault is set up and the folder they would use is the app's own folder (a folder of yours is fine: run `mg` inside your notes folder, or set `MG_MEMORY_VAULT`). With no vaults file and no `MG_MEMORY_VAULT`, the current folder stands in as the vault only when it is small enough to be a notes folder (up to 10,000 `.md` files and 100,000 files and folders, not counting `node_modules`, `.git` and the like; in a git repository, what `.gitignore` hides is not counted): a bigger one such as `/tmp` or your home folder is refused at once instead of being indexed for minutes, and the message says to set `MG_MEMORY_VAULT=<folder>` or run `mg memory init --into <folder>` once. On the *source connections* tab a new project can be named in three places: the field "Hoặc dự án mới" in the box "Thêm mã vào một dự án", and the last choice "+ dự án mới…" of the project select on each row of the table of codes and of the list of codes not in the registry yet. Each makes the registry first when it is not there yet; a name `mg` would refuse is answered in the box before anything is sent. The engine app still has no screens for the private app's model-based triage, for its Jev key, or for running a feature's measurement. The *Features* tab is here, with the engine's own features (the private app lists about 130 declarations) and with presets you can import and export; the app has no button that runs a feature's measurement.

## Share a preset

A **preset** is a named set of features. You can export one to a folder and give the folder to somebody; they import it. The folder follows a written format ([`scripts/brain/FORMAT.md`](scripts/brain/FORMAT.md)), version 1.

- `mg brain preset export <id> --to <new folder>` (or the button in the Features tab) copies the preset and the features it needs. Every file goes through a leak gate first: a path of your home folder, a key or token, or any name on your own deny list refuses the whole export, and nothing is written. The deny list is one name per line in `~/.config/memorygrid/engine-deny-names.txt` (`mg brain deny-names` shows it, and the app asks once and remembers it); an export with no names on it is refused unless you say you have none (`--allow-empty-deny`).
- `mg brain preset import <folder>` (or the button) only shows what would be added, until you add `--apply`. **An import copies declarations and files as data; it never runs, installs or executes anything it reads.** It refuses a symbolic link, a path that leaves the folder, a file the format does not know, and an id you already have (unless you say replace). `mg brain preset import-undo --apply` puts back exactly what the last import replaced.
- Loading a preset (`mg brain preset add <id> --apply`) records which features are on. It does not install the hooks, skills or commands they name. There is no signature: read a preset before you load it.

## Search by words, and by meaning

Out of the box, search matches words. It needs nothing else.

Search by meaning is optional. It needs [Ollama](https://ollama.com) and its embedding model `bge-m3` (`ollama pull bge-m3`, about 1.2 GB). When Ollama answers, search combines words and meaning; when it does not, search quietly stays on words. `mg memory status` says which one is on and why. A question that shares no word with a note and is not close enough in meaning finds nothing: search prefers an empty answer to a wrong note.

**The defaults were measured on one person's notes** (Vietnamese mixed with English, 99 judged questions): meaning beat words on full-sentence questions (hit@5 0.87 against 0.55) and lost on lookups of an identifier (0.58 against 0.85), so an identifier is searched by words alone. They have not been checked on other languages or kinds of notes. `scripts/memory-eval` measures them on yours; its README says how and what it cannot do.

## What it protects, and what it does not

- Writes go only into `captures/`, `kg/`, `knowledge/` and `learning/` of your first writable vault, and every write passes a secret scan first: a text that looks like a key or a token is refused and nothing is written.
- Text that comes back from your notes is marked as data. If an agent tries to save text that is mostly a copy of what it just read, the write waits for you to confirm it.
- Vaults after the first are read-only unless you set `mode: read-write`.
- There is no hook or policy here, so nothing stops an agent from running other tools you allow it to run. The server cannot see that.

## Learn a tool, a repository, an MCP server or a page

Tell your agent "learn how to use X" (it also answers to "học công cụ X"). The `learn-tool` skill makes the agent read the source, show you what it will run and **wait for your yes**, prove it once, and write what it learned as a skill in `<your vault>/skills-learned/<name>/`, with a pinned version and an `## Install` section so the skill works on another machine. Learned skills are never written into this checkout. `node scripts/agent-config/mount-learned-skills.mjs` links them into the agents you have installed, and `node scripts/agent-config/scan-stale-skills.mjs` lists the skills whose source changed.

**The only guard on what the agent installs or runs is your approval and the rules written in the skill.** Read what it asks you to approve.

## Benchmark

Measured on one MacBook on 2026-12-12. The corpus is the 189 "concepts" pages of the Kubernetes documentation (CC BY 4.0); 118 questions, each asked as written and reworded, and 72 that the pages do not answer. The questions were written by the author of MemoryGrid (an AI agent) and checked by a script and two models, with controls; **no person checked them**. Every system ran over MCP on stdio with its default settings. MRR is the average of 1 divided by the rank of the right page (1.000 is perfect).

| System | MRR as written | MRR reworded | Time to index |
| --- | --- | --- | --- |
| BM25 over the same files (not MCP) | 0.823 | 0.611 | 0.1 s |
| MemoryGrid, keyword search | 0.823 | 0.614 | under 0.1 s |
| MemoryGrid, with `bge-m3` (hybrid) | 0.833 | 0.713 | 10 s |
| Basic Memory 1.1.0, text | 0.489 | 0.345 | 252 s |
| Basic Memory 1.1.0, hybrid | 0.626 | 0.465 | 278 s |
| Basic Memory 1.1.0, semantic | 0.828 | 0.662 | 296 s |
| MCP reference memory server | 0.000 | 0.000 | 0.1 s |

- MemoryGrid with `bge-m3` and Basic Memory's semantic mode cannot be told apart here: the differences (+0.005 and +0.051) are inside the 95% interval around 0. Basic Memory's text and hybrid modes were far behind its semantic mode on these questions.
- Vectors help most when the question does not repeat the page's words: on reworded questions MemoryGrid's hybrid was about 0.10 above its keyword mode and above plain BM25.
- MemoryGrid's keyword search equals plain BM25 on these questions. It is not better.
- The reference server is a knowledge graph an agent fills; it matches the whole question as a substring, so it found nothing. It was not built for this job.
- Every searching system returns the closest notes for a question with no answer. MemoryGrid marks each result with how many of your words it found (`coverage`).

In Vietnamese, over 275 short invented notes (40 questions, each asked two ways):

| System | MRR as written | MRR reworded |
| --- | --- | --- |
| BM25 over the same files (not MCP) | 0.884 | 0.855 |
| MemoryGrid, keyword search | 0.905 | 0.858 |
| MemoryGrid, with `bge-m3` (hybrid) | 0.975 | 0.956 |
| Basic Memory 1.1.0, text | 0.282 | 0.346 |
| Basic Memory 1.1.0, hybrid | 0.403 | 0.447 |
| Basic Memory 1.1.0, semantic | 0.847 | 0.784 |

MemoryGrid with `bge-m3` scored higher than Basic Memory's semantic mode here (by 0.128 and 0.172, intervals above 0); in English, on the same notes, the two tied. With 40 questions and tidy invented notes, treat this as a hint, not a ranking.

Method, every number with its interval, the commands to run it again and everything that was not given a fair try: [`scripts/memory-eval/benchmark/README.md`](scripts/memory-eval/benchmark/README.md).

## Limits

- **Search.** The benchmark is one corpus of English documentation, run on one machine. MemoryGrid and Basic Memory used different embedding models on different hardware (`bge-m3` through Ollama on the author's Mac; Basic Memory's own model on CPU in a container), which can change the order of the two.
- **Questions with no answer.** Search returns the closest notes even when none answers. Cutting results by `coverage` lost more correct answers than it removed wrong ones, so MemoryGrid labels them instead.
- **The desktop app** is a beta, for macOS on Apple silicon only, and is **not signed or notarised**: macOS blocks the first start of a downloaded copy until you open it with right-click, Open. It was **not checked on a clean Mac**: the first launch, the Gatekeeper steps above, the update from one version to the next and the uninstall were not tried on a machine that never ran it. What was checked, on the author's Mac against a temporary home folder: its routes with a script of about 180 checks (a few were still failing or open when this was written), all 12 screens of the side bar in a headless browser, and a Claude Code session using the server inside the app.
- **Windows** is not supported: it is untested. **Linux** is checked by the test workflow (see Requirements), not by the author's daily use.
- **Secrets.** The write gate refuses known token formats and common credential patterns (a database URL with a password, `password = value`, an `Authorization: Bearer` header). It is a set of patterns, not a promise that every secret is caught.

## How this is built

Most of this code was written by AI coding agents (Claude Code and others) working under written plans. A plan states its thresholds before the work ("the index is at most 15% slower"), the tests are written to fail first, and a number is measured before it is claimed. The plans and the measurements are the maintainer's working records and are kept outside this repository. The maintainer sets the goals and decides what is merged. More than 2,000 tests are in `tests/` and next to the code.

## Maintenance and contributions

**Maintenance is best-effort**: one person, spare time. Read [CONTRIBUTING.md](CONTRIBUTING.md) before you write code, [SECURITY.md](SECURITY.md) to report a vulnerability privately, and the [Code of Conduct](CODE_OF_CONDUCT.md).

## Report a problem

Open an issue with the bug form. Include your Node version and operating system, the output of `mg memory status` (it shows counts and the names you chose, never the text of a note), and the steps that lead to it. Do not paste note text or a token.

## Licence

MIT, see `LICENSE`. The one installed package and the optional things that are not bundled are listed in `THIRD_PARTY.md`.
