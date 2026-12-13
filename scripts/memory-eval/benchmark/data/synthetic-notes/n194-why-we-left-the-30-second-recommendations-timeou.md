# Why we left the 30 second recommendations timeout alone

As I recall, the team opted not to touch the recommendations timeout, which remains 30 seconds for the time being. At the sync the previous week, Priya warned that a tighter limit would trigger false failures for people on sluggish mobile connections, and once we had gone through the error logs everyone concurred. Cutting the limit and adding retries were both discussed, but reliability won out over speed. If latency complaints resurface after the next release, we will reopen the question.
