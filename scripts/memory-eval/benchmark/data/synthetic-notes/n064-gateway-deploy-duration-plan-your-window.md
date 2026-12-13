# Gateway deploy duration: plan your window

Runbook note: a deploy of gateway takes 40 minutes from the moment the pipeline starts until health checks go green. Priya mentioned this during last week's release sync, after a rollout ran longer than the team had assumed. Before you kick off a deploy, make sure the change freeze calendar is clear and someone is available to watch dashboards the whole time. If the pipeline stalls, do not retrigger it immediately; check the rollout status first and ask in the platform channel.
