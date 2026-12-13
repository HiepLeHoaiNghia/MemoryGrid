# Decision: Keep secrets service in us-east-2

Decision: the secrets service stays where it is. To be explicit, secrets runs in the us-east-2 region, and all new consumers should be configured to call that endpoint directly. Priya raised moving it during last week's infrastructure sync, but we agreed that migrating would add risk without clear benefit, since most of our workloads already sit nearby. We will revisit this only if latency complaints appear after the next planning cycle.
