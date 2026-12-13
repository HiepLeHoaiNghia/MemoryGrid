# Deploy duration for support-desk

Runbook note: a deploy of support-desk takes 12 minutes from trigger to healthy status. Plan your window accordingly and avoid stacking other releases behind it. Priya mentioned this during last week's on-call handoff, after a rushed rollback made everyone assume it was much faster than it really is. When announcing a deploy in the team channel, tell people to expect the full duration before you declare it finished, and only mark it done once the health checks stay green.
