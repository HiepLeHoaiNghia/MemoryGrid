# Runbook: fleet language and tooling

Runbook snippet: before touching the deploy scripts or debugging a stuck rollout, remember that fleet is written in TypeScript. Install dependencies with the pinned Node version, run the type check first, and only then start the local agent. Priya mentioned during last quarter's on-call handoff that new teammates kept assuming the service was Go, which wasted time hunting for missing binaries. If the build fails, check the compiler output before restarting anything, and ask in the platform channel if unsure.
