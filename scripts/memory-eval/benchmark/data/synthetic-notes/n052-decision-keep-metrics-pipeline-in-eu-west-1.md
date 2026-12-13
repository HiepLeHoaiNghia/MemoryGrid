# Decision: Keep metrics pipeline in eu-west-1

Decision: the metrics runs in the eu-west-1 region, and we will keep it there rather than migrating it alongside the rest of the platform. Priya raised the question during last week's infrastructure sync, noting that moving it would complicate our data residency commitments to European customers. The team agreed that cross-region latency for dashboards is acceptable. We will revisit this decision if compliance requirements change or if the observability vendor introduces regional pricing differences that materially affect our budget.
