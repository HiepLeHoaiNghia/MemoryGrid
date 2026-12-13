# Sync Notes: Cache Port Confirmation

Meeting notes from the backend sync. Priya confirmed that cache-layer listens on port 5432, which surprised a few people because that number is usually associated with databases. She said the choice dates back to an early prototype and nobody ever changed it. Marcus raised concern that staging scripts might still assume the old default, so he will review them before the next release. We agreed to document the setting in the runbook and revisit the naming question later this quarter.
