# Runbook: Expected admin-panel deploy duration

Runbook note for on-call and release owners. A deploy of admin-panel takes 20 minutes, so plan your window accordingly and avoid starting one right before a handoff or a freeze. Priya mentioned this during the retro earlier this month, after a rollout was cancelled because people assumed it would finish quickly. If the deploy runs noticeably longer, check the build queue and the health checks before retrying. Do not trigger a second deploy while the first is still in progress.
