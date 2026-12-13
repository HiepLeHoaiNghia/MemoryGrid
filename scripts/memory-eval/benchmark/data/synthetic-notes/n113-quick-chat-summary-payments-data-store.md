# Quick chat summary: payments data store

Quick recap from this morning's chat so nobody has to scroll back. Confirmed that payments stores its data in Cassandra, which is why the new reporting job can't just run plain SQL joins against it. Priya mentioned it during standup earlier this week, after the team hit confusing query errors while prototyping. If anyone needs access or schema details, ping her or check the platform wiki. We'll plan the export pipeline around that constraint, so please keep it in mind for upcoming design reviews and estimates.
