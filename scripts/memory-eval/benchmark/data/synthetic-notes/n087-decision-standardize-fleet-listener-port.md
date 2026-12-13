# Decision: Standardize fleet listener port

Decision: fleet listens on port 9090, and all deployment configs, health checks, and firewall rules should reference that value. Context: during last week's infrastructure sync, Priya pointed out that two staging environments had drifted onto different defaults, which caused confusing timeouts for the monitoring team. We chose 9090 because it avoids clashes with the metrics exporters already running on our hosts. Any service needing a different binding must request an exception through the platform channel before changing configuration.
