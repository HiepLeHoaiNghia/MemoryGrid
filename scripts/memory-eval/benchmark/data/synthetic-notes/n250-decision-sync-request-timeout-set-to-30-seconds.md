# Decision: Sync request timeout set to 30 seconds

Decision: the request timeout of sync is 30 seconds. This replaces the previous value, which we changed recently after reviewing support complaints. Priya raised the issue during last week's platform review, noting that long-hanging calls were tying up worker threads and delaying unrelated jobs. The team agreed a shorter limit is safer for everyone. Clients should retry failed sync calls instead of waiting longer. Please update any local configs, scripts, or documentation that still reference the old timeout, and flag anything that breaks.
