# Quick note: where logging data lives

Quick recap from today's sync: logging stores its data in Cassandra, so anything we need to query about old events has to go through that cluster rather than the app database. Priya mentioned it again at the end of standup, since a couple of folks were hunting for log tables in Postgres earlier this week. The original reason was write throughput on the ingest side, and it just stuck. If you're building a dashboard, point it at the Cassandra-backed store and ping her with questions.
