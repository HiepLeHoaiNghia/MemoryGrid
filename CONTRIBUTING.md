<!-- living-docs-exempt — shipped to the engine repository as CONTRIBUTING.md -->
# Contributing

**Maintenance is best-effort.** One person maintains this in spare time. Issues and pull requests may wait weeks. A pull request that is not what the maintainer wants can be declined without a long discussion; that is not a judgement of you.

## Before you write code

Open an issue first for anything bigger than a typo or a one-line fix, and say what problem you have. A change that adds a new setting, a new command, a cloud service, an account, automatic capture of what an agent does, or anything for teams will most likely be declined: the engine is deliberately small, local, and writes only what you allow.

## Report a bug

Use the bug form. Give your Node version and operating system, the output of `mg memory status` (it shows counts and the names you chose, never the text of a note), and the steps. **Do not paste note text, keys or tokens.** A vulnerability goes through the private report described in `SECURITY.md`, not an issue.

## Run the tests

You need Node 22.16 or newer and pnpm 10.

```bash
pnpm install --frozen-lockfile
pnpm test
```

The tests run in CI without Ollama, so a test must not need it; one that needs something else (a network, a tool) must say so and skip itself when it is missing.

## What a good pull request looks like

- One change, with a test that fails without it. A bug fix has a test that reproduces the bug; a feature has tests for the edge it can break.
- Numbers, not adjectives. If you say something is faster or finds more, say how you measured it; `scripts/memory-eval` measures search on your own questions, with intervals.
- No new dependency unless there is no other way. The package has one dependency (`yaml`) on purpose.
- Plain markdown stays plain markdown: nothing that makes a note unreadable without the engine.
- English in code, comments and messages; the desktop app screens are in Vietnamese with an English catalog.

## Licence

By sending a pull request you agree that your work is under the MIT licence of this repository. Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
