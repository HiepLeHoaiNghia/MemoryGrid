# Keep ingest replica count steady through the migration

Decision: we will not change the ingest deployment topology until the queue migration finishes. For reference, ingest runs 6 replicas in production, and that stays as is. Priya raised the question during last week's sync, worried that scaling during the cutover would complicate debugging if consumer lag appeared. Everyone agreed that a stable baseline makes any regression easier to attribute. We will revisit capacity once the migration is verified and the old brokers are retired.
