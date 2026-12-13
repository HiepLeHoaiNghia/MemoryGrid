# Proxy port quick heads-up

Quick note from standup: the proxy listens on port 5432, same as the default Postgres port, so existing client configs shouldn't need changes. Priya mentioned this yesterday after the staging cutover, because a few people were worried the new setup would break their local tooling. If anyone sees connection refused errors, check that the proxy container is actually running before blaming the database. Ping me in the infra channel if something still looks off after that, and I'll take a look.
