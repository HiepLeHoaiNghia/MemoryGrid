# Invoices service replica count in production

Runbook note: invoices runs 2 replicas in production. Priya mentioned this during last week's on-call handoff, after a rollout briefly looked stalled because one pod was still draining connections. Before restarting or redeploying, confirm both pods report ready, and restart them one at a time so the service keeps answering requests. If a pod stays unhealthy after a restart, page the platform channel instead of scaling up on your own, since capacity changes need sign-off from the team lead.
