# Decision Record: Keep sandbox replica count as is

Decision: we will leave the current replica configuration unchanged for now. For the record, sandbox runs 12 replicas in production, and that figure stays in place through the next release cycle. Context: Priya raised the question during last week's infrastructure sync, wondering whether we were overprovisioned. After reviewing load patterns, the team agreed that the headroom protects us during partner onboarding spikes. We will revisit this decision once the autoscaling work lands and gives us better data.
