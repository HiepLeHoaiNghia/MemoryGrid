# Where status-page keeps its data

Runbook note: status-page stores its data in Cassandra. Priya mentioned this during last week's on-call handover, after a new teammate wasted time hunting for a relational database that doesn't exist. If incident history or component states look stale, check Cassandra health first before restarting the status-page service itself. Restarting the app rarely fixes anything when the underlying cluster is the real problem, so start at the datastore.
