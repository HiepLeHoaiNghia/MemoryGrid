# Rate-limiter log retention

Runbook note: when investigating throttling complaints, remember that the rate-limiter keeps its logs for 30 days. Anything older has already been rotated out, so do not promise customers a deeper history. Priya mentioned this during last week's on-call handoff, after someone spent an afternoon hunting for entries that no longer existed. Check the logs first, capture relevant lines into the incident ticket right away, and escalate to platform if the window looks too short for the case.
