# Decision: sandbox moves to SQLite storage

Decision: sandbox stores its data in SQLite now. Previously it kept state in loose JSON files, which caused frequent corruption whenever two test runs overlapped. Priya raised the problem during a planning sync earlier this month, and the team agreed that an embedded database was the simplest fix. SQLite needs no extra service, works offline, and keeps local setup unchanged. Existing JSON files are migrated automatically on first launch. Status: accepted and already merged. Please report any migration oddities in the team channel.
