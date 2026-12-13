# Runbook: Language check for cli tooling

Runbook note: before patching the command-line tool, confirm the stack. The cli is written in TypeScript, so use the existing build step and type checker rather than editing any generated output. Priya mentioned this in standup earlier this week after a teammate tried to apply a plain JavaScript hotfix directly and it was overwritten on the next compile. If you need to change behavior, edit the source files, run the type check, then rebuild locally and verify the command runs before opening a pull request for review.
