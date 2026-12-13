<!-- plan-exempt — reference text maintained with the learn-tool skill and its tests (approved: APPROVE: build ms-261129-tools-control-layer; the plan path is left out on purpose, the engine must not name it). living-docs-exempt — reference of the repository skill learn-tool. -->
# Templates for a learned skill, one per kind of source

A learned skill uses only the fields of the Agent Skills specification: `name` (equal to the folder), `description`, `compatibility`, `metadata` (every value is text). Do not add `user-invocable` or any other field. `scripts/agent-config/scan-stale-skills.mjs` in the MemoryGrid checkout rejects a skill that does.

The description says **what it does and when to use it**, in the third person, with the words a person says ("học X", "dùng X để ..."). It is the only text every session reads, so keep it under about 300 characters, and never above 1,024.

## Fields that every kind shares

| Field | Meaning |
|---|---|
| `metadata.source_kind` | `"cli"`, `"mcp"`, `"repo"`, `"docs"`, `"app"` or `"service"` |
| `metadata.pinned` | the version, commit or page hash the skill was learned from; the scan compares it with the real one |
| `metadata.source` | where it was learned from (URL, package name); no secret, no path of this machine |
| `metadata.proof` | `"ran"`: a real example ran and the result is recorded. `"read-only"`: read, nothing was run |
| `metadata.verified` | the date of the last check, `YYYY-MM-DD` |
| `compatibility` | what the machine needs: operating system, package manager, network, other tools (at most 500 characters) |

## Optional fields the inventory reads

`mg tools` lists every learned skill with its state. It never runs a command taken from a skill: it builds the install, upgrade and open commands from fixed templates out of the fields below, and it refuses a value that is not of the form shown (the row says `refused`).

| Field | Kind | Meaning and allowed form |
|---|---|---|
| `metadata.installed_by` | cli, mcp, app, service | what installed it: `uv-tool`, `brew`, `npm`, `local-checkout`, `app-bundle`, `none` or `unknown`. Left out, it is read from the real path of the binary |
| `metadata.package` | cli | the package name when it differs from the binary (`specify-cli` for `specify`). With `installed_by: "uv-tool"` it may carry extras (`markitdown[all]`); with `npm` it may be scoped (`@playwright/mcp`); with `brew` it may be a tap form (`owner/tap/name`); anything else is letters, digits, `.` `_` `+` `-` only |
| `metadata.bundle` | app | `/Applications/<Name>.app` or `~/Applications/<Name>.app` |
| `metadata.app_name` | app | the name `open -a` takes (letters, digits, spaces, `.` `_` `+` `-`) |
| `metadata.health_url` | app, service | `http://127.0.0.1:<port>/<path>` or `http://localhost:<port>/<path>`; an answer below HTTP 500 within 2 seconds means running |
| `metadata.checkout` | app, service | `~/<folder>` where the code lives; shown to the person, never used in a command |

A command-line tool whose package is not named like its binary:

```yaml
metadata:
  source_kind: "cli"
  binary: "specify"
  package: "specify-cli"
  installed_by: "uv-tool"
  pinned: "0.11.1"
```

## cli: a command-line tool (proof: ran)

```markdown
---
name: jq
description: Filters and reshapes JSON with jq. Use when the user mentions jq or wants one field, a filtered list or a reshaped copy out of a JSON file.
compatibility: macOS or Linux with Homebrew; needs the network once to install.
metadata:
  source_kind: "cli"
  binary: "jq"
  pinned: "1.7.1"
  source: "https://jqlang.github.io/jq/"
  proof: "ran"
  verified: "2026-11-29"
---
# jq

## Install
Pinned: 1.7.1 (the same version, not necessarily the same binary). Installed outside MG by the package manager.
- Check: `jq --version` must contain 1.7.1.
- If missing: show the user `brew install jq` and wait for approval; if the version differs, say so, do not force it.

## Approved commands
- `jq '.a' file.json`: prints field a. Approved by the user on 2026-11-29.
- `jq --version` and `jq --help`: read-only.

## Verified example
Command: `echo '{"a":1}' | jq '.a'`. Result: `1`. Tool version: 1.7.1. Verified: 2026-11-29.

## Rules
- Run only the approved commands without asking; anything else, ask first.
```

## mcp: an MCP server (proof: ran)

Run `tools/list` once and one harmless tool call. `pinned` is the hash of the tool names and their input schemas, or, for a server that comes from a package, the package version; the agent recomputes it, the scan reports `manual`. When the version was not learned yet write `pinned: "unknown"`: the scan then reports it stale, which is the truth.

```markdown
---
name: context7
description: Looks up current library documentation through the context7 MCP server. Use when the user asks how to use a library, framework or API, or wants up-to-date code examples.
compatibility: needs Node.js 18 or later and the network; the server is started by the agent's MCP configuration.
metadata:
  source_kind: "mcp"
  pinned: "sha256 of the sorted tool names and schemas"
  source: "https://github.com/upstash/context7"
  proof: "ran"
  verified: "2026-11-29"
---
## Install
Pinned: the package version the configuration names. The server and its cache live outside MG (the agent's MCP configuration, `~/.cache`).
- Check: list the tools; the hash must equal `pinned`.

## Tools
- `<tool>`: when to use it, one input that worked and what came back.
```

## repo: a repository (proof: read-only unless the user approves the exact command)

Read the README, the docs folder and the manifest. `pinned` is the commit (`git ls-remote <url> HEAD`). Clone only into `~/.cache/memorygrid/sources/<name>@<sha>`, never into MG. Run nothing from the repository unless the user approves the exact command, and then in a temporary folder.

```markdown
---
name: jq-source
description: How the jq repository is laid out and how to build or extend it. Use when the user names the jqlang/jq repository or asks about its source, build or contribution steps.
compatibility: needs git and the network; building needs a C toolchain.
metadata:
  source_kind: "repo"
  url: "https://github.com/jqlang/jq"
  pinned: "<commit sha>"
  source: "https://github.com/jqlang/jq"
  proof: "read-only"
  verified: "2026-11-29"
---
## Install
Pinned: commit <sha>. The clone lives in `~/.cache/memorygrid/sources/jq@<sha>` (outside MG): `git clone <url>` then `git checkout <sha>`, after approval.

## What to know
- Layout, entry points, how to build, how to test: what the files say, with the file name for each claim.
- What was not run: say it.
```

## docs: a documentation page or an API reference (proof: read-only)

Fetch only the page the user named (and pages it links to only if the user asked). `pinned` is the SHA-256 of the page text. A page that changes often is still learned: when the hash differs the scan reports it stale and the agent rereads. Never claim an API call was made if it was not; an example that needs a key is recorded as read, with the name of the environment variable.

```markdown
---
name: stripe-api-docs
description: Notes on the Stripe API reference page the user chose. Use when the user asks how to call the Stripe API or what a Stripe object contains.
compatibility: needs the network to reread the page.
metadata:
  source_kind: "docs"
  url: "https://stripe.com/docs/api"
  pinned: "<sha256 of the page text>"
  source: "https://stripe.com/docs/api"
  proof: "read-only"
  verified: "2026-11-29"
---
## Install
Nothing to install. Pinned: the page hash. Check: fetch the page and compare the hash.

## What to know
- The facts the page states, with the section name; what it does not say.
- No API call was made. A call needs the key in the environment variable STRIPE_API_KEY, which this file never holds.
```

## app: a program with a window or a bundle (proof: read-only, or ran if you started it with approval)

Check that the bundle is where the skill says. A health URL is optional (an app that serves a local page has one). `pinned` may be left out: an app is judged by whether it is installed and whether it answers, not by a version. The inventory opens it with `open -a "<app_name>"` after the person approves; it starts nothing itself.

```markdown
---
name: bitwarden
description: Notes on the Bitwarden desktop app on this machine. Use when the user asks whether Bitwarden is installed or open, or wants it opened.
compatibility: macOS; the app lives in /Applications.
metadata:
  source_kind: "app"
  bundle: "/Applications/Bitwarden.app"
  app_name: "Bitwarden"
  installed_by: "app-bundle"
  source: "https://bitwarden.com/download/"
  proof: "read-only"
  verified: "2026-11-29"
---
## Install
Nothing to pin. Installed outside MG from the vendor's page. Check: the bundle exists.

## What to know
- How it starts, where its data lives, what it needs (what the vendor says, with the page).
- Nothing was run: say it.
```

## service: a local server with no bundle (proof: read-only, or ran if you started it with approval)

The check is the health URL alone. Say in `## Install` how the person starts it; the inventory only shows `stopped` when it does not answer.

```markdown
---
name: memory-http
description: Notes on the local memory service. Use when the user asks whether the memory service is running or how it is started.
compatibility: macOS or Linux; a local checkout of the service.
metadata:
  source_kind: "service"
  health_url: "http://127.0.0.1:8765/health"
  installed_by: "local-checkout"
  checkout: "~/p-source/memory-service"
  proof: "read-only"
  verified: "2026-11-29"
---
## Install
Nothing to pin. The code lives in the folder named in `checkout`, outside MG. Check: the health URL answers.

## What to know
- The command that starts it and the port it uses, as the README states, with the file name.
```
