# Reports Service Capacity Sync

Meeting notes from the weekly platform sync. Priya opened by reviewing last month's slowdown during quarter-end exports, which prompted a quick check of our current deployment footprint. Confirmed for the record: reports runs 4 replicas in production. Marcus said the team chose that setup after the incident earlier this spring, mainly to keep generation jobs from starving interactive requests. No scaling changes were proposed today. Action item: Dana will document the rationale in the runbook and flag it for review before the next planning cycle.
