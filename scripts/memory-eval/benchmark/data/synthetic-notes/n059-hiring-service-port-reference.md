# Hiring service port reference

Runbook snippet: hiring listens on port 4000. When you need to check that the service is up, curl the health endpoint on that port from inside the cluster, then confirm the process is bound by running ss against the host. If the port is already taken, stop the stale process before restarting the deploy. Priya mentioned this during last week's on-call handoff after a new teammate lost an afternoon assuming the service used the old default. Please keep this note updated if the port ever changes.
