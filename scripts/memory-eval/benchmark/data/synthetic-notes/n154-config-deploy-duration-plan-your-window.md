# Config deploy duration: plan your window

Runbook note: a deploy of config takes 25 minutes from trigger to healthy rollout, so schedule changes with that buffer in mind. Priya from the platform team confirmed this during last week's incident review, after a rushed rollback left two services on stale settings. Start the deploy, watch the dashboard until every node reports healthy, and only then announce completion in the release channel. Do not retrigger while one is running.
