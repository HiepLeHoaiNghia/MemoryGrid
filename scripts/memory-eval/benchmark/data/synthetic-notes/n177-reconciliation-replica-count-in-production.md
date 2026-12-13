# Reconciliation replica count in production

Runbook note: reconciliation runs 8 replicas in production. Priya mentioned this during last week's on-call handoff, after the team spread the workload to reduce lag when upstream queues back up. Before scaling up or down, check the dashboard for lag and confirm no deploy is in progress. If a replica crashes, let the scheduler restart it first, then page the owning team only if it fails repeatedly.
