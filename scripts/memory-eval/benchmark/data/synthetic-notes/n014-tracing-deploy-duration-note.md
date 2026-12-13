# Tracing deploy duration note

Runbook note: a deploy of tracing takes 8 minutes from the moment the pipeline kicks off until the last pod reports healthy. Plan your change window accordingly and avoid stacking other releases behind it. Priya mentioned this during last week's on-call sync, after a rollout got cut short because someone assumed it finished sooner. If the rollout looks stuck, check the pipeline logs before restarting anything, and post in the platform channel so the next person on call knows what happened.
