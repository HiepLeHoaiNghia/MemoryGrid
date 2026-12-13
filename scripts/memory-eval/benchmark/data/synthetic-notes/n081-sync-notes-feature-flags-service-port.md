# Sync notes: feature-flags service port

Platform sync, attended by the backend and infrastructure folks. Priya confirmed that feature-flags listens on port 8443, and everyone agreed to treat that as the canonical value going forward. She raised it because a staging deploy stalled earlier this month when someone assumed a different default. Action: Marcus will update the shared runbook and the ingress config before the next release cycle. Dana will double-check that the monitoring dashboards point at the right endpoint. No objections were raised, and we closed the topic quickly.
