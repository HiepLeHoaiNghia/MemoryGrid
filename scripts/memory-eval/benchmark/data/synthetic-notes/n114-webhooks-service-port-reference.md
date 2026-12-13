# Webhooks service port reference

Runbook snippet: webhooks listens on port 5432. Priya mentioned this during last week's on-call handoff, after a teammate lost an afternoon assuming the service sat on the usual HTTP port. Before debugging connection refusals, confirm your firewall rules, load balancer health checks, and local client configs all point at 5432 for webhooks. If a probe fails, check that the service process is running before touching any network settings, and note what you found in the incident channel so the next person can skip the guesswork.
