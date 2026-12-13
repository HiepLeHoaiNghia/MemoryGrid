# Deploy timing for experiments service

Runbook note: a deploy of experiments takes 8 minutes from the moment the pipeline starts until the health checks report green. Plan your rollout window around that, and do not trigger a second deploy while the first is still draining old pods. Priya mentioned this during last week's release sync, after a teammate cancelled a deploy halfway and left the service in a half-updated state. If the pipeline runs noticeably longer, check the image registry and the readiness probes before retrying.
