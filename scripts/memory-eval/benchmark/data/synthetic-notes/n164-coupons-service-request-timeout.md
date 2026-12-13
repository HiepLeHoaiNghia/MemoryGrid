# Coupons Service Request Timeout

Runbook note: the request timeout of coupons is 3 seconds. If checkout latency spikes, confirm the client is not overriding this value before restarting anything. Priya mentioned during last week's incident review that retries piled up because an upstream gateway ignored the limit, so check gateway config first. After any change, watch the coupons error dashboard for a full deploy cycle, and record findings in the team channel.
