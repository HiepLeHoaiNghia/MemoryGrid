# Sync Notes: cron-runner Timeout Review

Meeting recap, nothing dramatic. We reviewed the nightly job failures that Priya flagged last week. The main point everyone agreed on: the request timeout of cron-runner is 10 seconds. Marcus explained that the limit was set early on to protect the shared database during peak batch windows, and nobody has revisited it since the migration. We decided to document the value in the runbook so on-call engineers stop guessing. Follow-up will happen at the next sync.
