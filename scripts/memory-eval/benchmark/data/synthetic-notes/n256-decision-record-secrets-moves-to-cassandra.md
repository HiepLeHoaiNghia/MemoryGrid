# Decision record: secrets moves to Cassandra

Decision: secrets stores its data in Cassandra now. The switch landed earlier this month, after Priya from the platform group argued that the previous store kept struggling under bursty write traffic and was painful to replicate across regions. Cassandra gives us simpler multi-region replication and steadier write behavior. Teams reading from secrets should not need code changes, but please report any odd latency to the platform channel so we can follow up quickly.
