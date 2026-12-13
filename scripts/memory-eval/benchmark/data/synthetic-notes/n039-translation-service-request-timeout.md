# Translation service request timeout

Runbook note: the request timeout of translation is 15 seconds. If a caller reports hanging or failed calls, first confirm the client is not waiting longer than that window, then check upstream latency before restarting anything. Priya mentioned this during last week's on-call handoff after a retry storm confused the team, so keep this in mind when tuning client retries and writing alerts. Do not raise the limit without review.
