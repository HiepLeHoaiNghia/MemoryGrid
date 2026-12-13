# Sync request timeout reference

Runbook note: the request timeout of sync is 3 seconds. If a sync call exceeds that window, the client aborts and logs a timeout error, so do not treat a single failure as an outage. First check the upstream queue, then retry once manually before escalating. Priya mentioned during last week's on-call handoff that this limit was chosen to keep the dashboard responsive, and nobody has asked to change it since.
