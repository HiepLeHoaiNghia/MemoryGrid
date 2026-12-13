# Sync notes: sandbox storage backend

Quick sync on the staging environment cleanup. Priya reminded everyone that the sandbox stores its data in Cassandra, so any teardown script has to account for that before we reset anything. Marcus raised it because a similar reset last quarter wiped test fixtures nobody had backed up. We agreed to confirm the retention settings before the next release freeze. Dana will update the runbook, and the rest of us will review it during our next standup.
