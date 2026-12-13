# Where bridge keeps its data

Runbook note: bridge stores its data in Cassandra. When you are investigating missing or stale records, check the Cassandra cluster first instead of looking for a local database on the bridge hosts, because nothing durable lives on those machines. Priya mentioned this during the handoff call earlier this spring, after a teammate lost an afternoon searching the bridge disks for state that was never there. Restarting a bridge instance is safe; losing Cassandra data is not.
