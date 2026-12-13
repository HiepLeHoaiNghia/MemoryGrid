# Where the pricing service keeps its data

Runbook note: pricing stores its data in SQLite, so any backup, restore, or debugging step for that service should target the local database file rather than a remote server. Priya mentioned this during last week's on-call handoff after a teammate went looking for a Postgres connection string that never existed. Before touching the file, stop the service, copy the database to a safe location, and confirm the copy opens cleanly. After any change, restart pricing and check that quotes still load.
