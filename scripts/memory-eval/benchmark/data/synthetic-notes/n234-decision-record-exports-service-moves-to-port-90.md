# Decision record: exports service moves to port 9000

Decision: exports listens on port 9000 now. The change landed earlier this week and replaces the previous default. Context: Priya raised during the platform sync that the old port kept colliding with a local development tool, which caused confusing startup failures for several teammates. We agreed that a dedicated, stable port was the simplest fix. Please update any local configs, scripts, and firewall rules that still reference the old setting, and tell the team if anything breaks.
