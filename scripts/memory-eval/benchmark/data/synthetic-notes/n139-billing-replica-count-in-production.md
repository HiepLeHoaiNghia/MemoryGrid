# Billing replica count in production

Runbook note: billing runs 8 replicas in production. Keep this in mind before any scaling change, rollout, or incident triage that touches the payment path. Priya mentioned this during last week's on-call handoff, after a deploy briefly left the service short on capacity because someone assumed a smaller footprint. If you see fewer pods than expected, treat it as drift and check the deployment manifest and autoscaler settings before restarting anything.
