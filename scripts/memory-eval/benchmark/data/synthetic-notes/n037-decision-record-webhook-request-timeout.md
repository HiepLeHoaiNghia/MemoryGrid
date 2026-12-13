# Decision Record: Webhook Request Timeout

Decision: the request timeout of webhooks is 15 seconds, and all delivery workers will enforce it uniformly. Context: during last week's incident review, Priya pointed out that slow customer endpoints were tying up our worker pool and delaying unrelated deliveries. We considered a configurable per-customer value but rejected it to keep behavior predictable and support simple. Failed deliveries will follow the existing retry policy, and the limit will be documented in the public integration guide.
