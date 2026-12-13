# Decision: Keep quotas on RabbitMQ job intake

Decision: the quotas service stays on its current ingestion path, and quotas consumes jobs from RabbitMQ. We considered moving to direct HTTP calls from the billing service, but Priya pointed out during last month's architecture sync that retries and backpressure are already handled well by the broker. Switching now would add risk without clear benefit. We will revisit the choice if queue operations become a recurring burden for the on-call rotation.
