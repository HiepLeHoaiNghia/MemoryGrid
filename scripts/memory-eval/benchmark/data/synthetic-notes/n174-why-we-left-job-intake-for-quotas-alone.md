# Why we left job intake for quotas alone

As I recall, we chose not to alter how quotas receives work; it continues pulling jobs from RabbitMQ. Someone suggested having the billing service call it directly over HTTP, yet at the architecture sync last month Priya noted the broker already manages retries and backpressure nicely. A migration now would introduce risk and offer little gain. If running the queue starts burdening the on-call rotation repeatedly, we'll reconsider.
