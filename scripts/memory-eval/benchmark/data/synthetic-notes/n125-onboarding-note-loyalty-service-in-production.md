# Onboarding Note: Loyalty Service in Production

Welcome to the team! One thing worth knowing early: loyalty runs 3 replicas in production. Priya mentioned during last month's infrastructure review that we settled on this setup after a brief outage last spring, when a single instance became a bottleneck during a promotion. Before you deploy anything touching that service, check the dashboards and ask in the platform channel if anything looks unusual. Nobody expects you to memorize the details on day one.
