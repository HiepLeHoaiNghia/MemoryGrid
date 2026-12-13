# Sync Notes: Auth Service Timeout Review

Quick sync on the gateway retry behavior. Priya confirmed that the request timeout of auth is 10 seconds, and nobody in the room disagreed. She raised it because the mobile team kept seeing slow login failures after last week's deploy. We agreed the current value is acceptable for now, but the client retry logic needs to respect it more carefully. Marcus will review the retry settings and share findings at the next standup. Dana will update the runbook so on-call engineers know where the timeout is configured.
