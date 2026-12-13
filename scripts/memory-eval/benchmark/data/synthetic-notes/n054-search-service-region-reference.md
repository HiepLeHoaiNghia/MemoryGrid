# Search service region reference

Runbook note: the search runs in the eu-west-1 region. Keep this in mind when you open a dashboard, set a CLI profile, or page the on-call engineer during an incident. Priya confirmed it in standup earlier this week after someone spent an hour looking for search logs in the wrong region. Before debugging latency or failed queries, set your default region to eu-west-1 and then check the usual alarms.
