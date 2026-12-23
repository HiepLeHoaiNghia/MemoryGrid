<!-- living-docs-exempt — README of the exported engine repository, not a docs/features doc -->
<h1 align="center">
  <img src="docs/assets/logo-header.png" width="47" height="64" align="absmiddle" alt="MemoryGrid logo: half a brain joined to circuit lines" />
  MemoryGrid
</h1>

<p align="center"><a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT licence"></a> <a href="docs/reference.md#requirements"><img src="https://img.shields.io/badge/node-%3E%3D22.16-3fb950.svg" alt="Node 22.16 or newer"></a> <a href="https://github.com/HiepLeHoaiNghia/MemoryGrid/actions/workflows/test.yml"><img src="https://github.com/HiepLeHoaiNghia/MemoryGrid/actions/workflows/test.yml/badge.svg" alt="Test"></a></p>

> **A memory for AI coding agents that is a folder of markdown files on your machine.**
> They search and write your own notes through [MCP](https://modelcontextprotocol.io); a fact that changes keeps its old value with an end date; nothing is written unless you or the agent asks. No account, no cloud, no server to run to get started.

<p align="center"><a href="#install-under-1-minute"><strong>Install (under 1 minute)</strong></a> &nbsp;·&nbsp; <a href="#why-i-built-this">Why</a> &nbsp;·&nbsp; <a href="#benchmark">Benchmark</a> &nbsp;·&nbsp; <a href="#limits">Limits</a> &nbsp;·&nbsp; <a href="docs/reference.md">Reference</a></p>

<p align="center"><sub><strong>English</strong> &nbsp;·&nbsp; <a href="docs/readme/README.vi.md">Tiếng Việt</a> (the first screens, install, benchmark and limits; the full reference is in English)</sub></p>

Works with **Claude Code** and **omp** (`mg memory connect` was checked against each host's own documentation). For Codex, Cursor, Cline, VS Code and Gemini CLI it prints the common `mcpServers` shape, which is **not checked** against those hosts; any host that runs a stdio command can use it.

![Terminal demo: a search over runbook notes finds the backup runbook first, then a fact that changes from MySQL to PostgreSQL and is asked as of March and as of September](docs/assets/demo.gif)

<sub>Real output of `mg memory search "what to do when the nightly dump fails"` (3 of 7 results shown), and `mg memory kg add` and `mg memory kg query --as-of=…`; the typing is replayed. A made-up vault of 8 notes of a small team (runbooks, decisions, a journal), keyword search only (no Ollama).</sub>

```mermaid
flowchart LR
  A["AI coding agent<br/>Claude Code, omp"] -->|"MCP over stdio"| S["MemoryGrid<br/>memory server"]
  S --> F[("Your folder of<br/>markdown files")]
  S -.-> I[("Search index<br/>derived, can be deleted")]
```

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
memorygrid setup --apply    # makes ~/memorygrid-notes, connects the memory server to Claude Code, adds three hooks and links the skills, for the agents whose command is on your PATH
```

Options: `--agent-write` lets your agent record notes and progress lines (else it only previews), `--preset project-manager` adds the skills and tools of a person who runs projects, `--light` suits a small laptop or quota (a short tool list, no usage log).
Then ask your agent to search your notes. Measured in a clean `node:22.16.0-slim` container (no git, no pnpm): the install took 1.17 s and the first search 0.07 s. Search by words works at once; search by meaning is optional and `memorygrid memory vectors` walks you through it. No notes yet? `memorygrid memory sample --use` writes a made-up bakery vault to try it on. Each host, a shared service for a large vault, and working on the code from a clone: [Install in detail](docs/reference.md#install-in-detail).

### Upgrade

```bash
npm ls -g memorygrid                 # the version you have
npm install -g memorygrid@latest
```

The connection, the hooks and the skill links hold the path of the installed folder, which npm replaces in place, so they keep working. If you changed Node version since `setup` (for example with nvm), they still point at the copy installed under the old Node: run `memorygrid setup --remove --apply`, then `memorygrid setup --apply`. Your notes and the index are not touched. What changed in each version: the [releases](https://github.com/HiepLeHoaiNghia/MemoryGrid/releases).

The desktop app does not update itself yet; it has a **Check for updates** button, and the steps to upgrade are in [the desktop app section](docs/reference.md#the-desktop-app).

### Uninstall

```bash
memorygrid setup --remove --apply    # takes out the hooks, the skill links and the connection; never touches your notes
npm uninstall -g memorygrid
```

Nothing deletes your data: the notes folder (`~/memorygrid-notes`, or the one you chose), `~/.config/memorygrid` (the vaults file and settings) and `~/.cache/mg-memory` (the search index, derived from your notes) stay until you delete them.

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

Behind these eleven there are sixteen read-only tools that show what the app's screens show, and ten that can change something only after a preview and only when you have switched on "agents may write" (it is off until you do). [All 37 tools in detail](docs/reference.md#all-the-tools-in-detail).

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

In Vietnamese, over 275 short invented notes (40 questions, each asked two ways), MemoryGrid with `bge-m3` scored 0.975 as written and 0.956 reworded, Basic Memory's semantic mode 0.847 and 0.784, and plain BM25 0.884 and 0.855. MemoryGrid was higher than Basic Memory's semantic mode by 0.128 and 0.172 (intervals above 0); in English, on the same notes, the two tied. With 40 questions and tidy invented notes, treat this as a hint, not a ranking. The whole table: [Benchmark in Vietnamese](docs/reference.md#benchmark-in-vietnamese).

Method, every number with its interval, the commands to run it again and everything that was not given a fair try: [`scripts/memory-eval/benchmark/README.md`](scripts/memory-eval/benchmark/README.md).

## Limits

- **Search.** The benchmark is one corpus of English documentation, run on one machine. MemoryGrid and Basic Memory used different embedding models on different hardware (`bge-m3` through Ollama on the author's Mac; Basic Memory's own model on CPU in a container), which can change the order of the two.
- **Questions with no answer.** Search returns the closest notes even when none answers. Cutting results by `coverage` lost more correct answers than it removed wrong ones, so MemoryGrid labels them instead.
- **The desktop app** is a beta, for macOS on Apple silicon only, and is **not signed or notarised**: macOS blocks the first start of a downloaded copy until you open it with right-click, Open. It was **not checked on a clean Mac**: the first launch, the Gatekeeper steps in [the desktop app section](docs/reference.md#the-desktop-app), the update from one version to the next and the uninstall were not tried on a machine that never ran it. What was checked, on the author's Mac against a temporary home folder: its routes with a script of about 180 checks (a few were still failing or open when this was written), all 12 screens of the side bar in a headless browser, and a Claude Code session using the server inside the app.
- **Windows** is not supported: it is untested. **Linux** is checked by the test workflow (see [Requirements](docs/reference.md#requirements)), not by the author's daily use.
- **Secrets.** The write gate refuses known token formats and common credential patterns (a database URL with a password, `password = value`, an `Authorization: Bearer` header). It is a set of patterns, not a promise that every secret is caught.

## How this is built

Most of this code was written by AI coding agents (Claude Code and others) working under written plans. A plan states its thresholds before the work ("the index is at most 15% slower"), the tests are written to fail first, and a number is measured before it is claimed. The plans and the measurements are the maintainer's working records and are kept outside this repository. The maintainer sets the goals and decides what is merged. More than 2,000 tests are in `tests/` and next to the code.

## More

- [Reference](docs/reference.md): all 37 tools, the features, the desktop app, presets, how search works, what is protected, how an agent learns a tool.
- [Progress log](docs/progress-log.md): "where are we" for work that takes weeks.
- [Tiếng Việt](docs/readme/README.vi.md): the first screens, install, benchmark and limits.

## Maintenance and contributions

**Maintenance is best-effort**: one person, spare time. Read [CONTRIBUTING.md](CONTRIBUTING.md) before you write code, [SECURITY.md](SECURITY.md) to report a vulnerability privately, and the [Code of Conduct](CODE_OF_CONDUCT.md).

## Report a problem

Open an issue with the bug form. Include your Node version and operating system, the output of `mg memory status` (it shows counts and the names you chose, never the text of a note), and the steps that lead to it. Do not paste note text or a token.

## Licence

MIT, see `LICENSE`. The one installed package and the optional things that are not bundled are listed in `THIRD_PARTY.md`.
