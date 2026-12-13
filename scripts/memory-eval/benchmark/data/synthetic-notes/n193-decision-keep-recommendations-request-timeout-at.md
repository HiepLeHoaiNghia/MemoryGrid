# Decision: Keep recommendations request timeout at 30 seconds

Decision: the request timeout of recommendations is 30 seconds, and we will leave it unchanged for now. During last week's sync, Priya argued that shortening it would cause spurious failures for users on slow mobile connections, and the team agreed after reviewing the error logs. We considered lowering the limit and adding retries, but chose stability over speed. We will revisit this decision if latency complaints return after the next release.
