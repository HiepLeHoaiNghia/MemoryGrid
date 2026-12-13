# Decision: Fixed listening port for the ingest service

Decision: the ingest listens on port 8080 in every environment, and we will stop using per-environment overrides. Context: during last week's sync, Linh pointed out that mismatched ports kept breaking the staging health checks and confusing newcomers reading the deployment scripts. Consequence: firewall rules, load balancer configs, and local compose files should all reference 8080 explicitly. Anyone needing a different value must raise it with the platform team first.
