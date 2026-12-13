# Decision record: tracing log retention extended to 60 days

Decision: tracing keeps its logs for 60 days. This replaces the shorter window we used before. Context: during last month's incident review, Priya pointed out that several intermittent failures took us longer to diagnose than the old retention allowed, so the evidence had already expired by the time we looked. The platform team agreed the extra storage cost is acceptable. The change was rolled out recently and applies to all services. Please update any runbooks that still mention the old retention behavior.
