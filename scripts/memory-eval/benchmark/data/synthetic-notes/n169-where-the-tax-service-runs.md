# Where the tax service runs

Runbook note: the tax service runs in the eu-west-1 region, so point any dashboards, log queries, and failover drills there first. Priya mentioned this during last week's on-call handoff after someone spent an hour searching the wrong region for missing pods. The service was placed there earlier this year to stay close to the data residency requirements our finance partners asked for. If an alert fires and you cannot find the workload, confirm your CLI profile region before escalating.
