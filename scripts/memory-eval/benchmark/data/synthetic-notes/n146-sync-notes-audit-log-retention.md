# Sync Notes: Audit Log Retention

Meeting notes from the platform sync. Priya raised a concern while reviewing the incident from last week: the team could not trace a failed deployment because the relevant entries were already gone. We confirmed that audit keeps its logs for 7 days, which is shorter than many of us assumed. Marcus pointed out that the default was set early on to save storage and was never revisited. Everyone agreed to bring the question back at the next planning session before changing anything.
