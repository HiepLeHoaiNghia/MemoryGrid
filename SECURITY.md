<!-- living-docs-exempt — shipped to the engine repository as SECURITY.md -->
# Security policy

MemoryGrid engine is maintained by one person, as a side project. There is no security team and no promised response time.

## Report a vulnerability privately

Use this repository's **Security tab, "Report a vulnerability"**. The report is visible only to the maintainer. Please do not open a public issue for a vulnerability, and do not paste a real key, token or note text anywhere.

Say what you did, what you expected, what happened, the version (`npm ls -g memorygrid`, or `version` in `package.json`), your Node version and operating system. A short script or a note file that shows it is the most useful thing.

## What is in scope

- The memory server and the `mg` command: reading or writing outside the vault folders, a secret saved when the write gate should have refused it, text from a note that an agent is led to run as an instruction, a way to make the server or `mg` run code the user did not approve.
- The installer of the agent hooks and the `learn` skill: a change it makes without the preview, or that it cannot remove.
- The shared service (`mg memory connect --http`): reaching it without the token.
- The desktop app: the same, and anything that reaches outside the folders you chose.

## What is not

- Anything that needs you to run a command or install a skill you were shown and approved: the engine's only guard there is your approval.
- A secret scan that misses a password written as plain words, or a credential split over two lines. The scan is a set of known formats and common patterns, not a promise that every secret is found (see the README).
- Problems in Ollama, in Node, in SQLite or in your agent host.
- macOS asking you to open the unsigned app by hand. The app is not signed or notarised.

## What happens next

The maintainer reads reports when time allows, says whether it is a vulnerability, and fixes it in a release; the fix is described in the release notes after it is out. Only the latest release is supported.
