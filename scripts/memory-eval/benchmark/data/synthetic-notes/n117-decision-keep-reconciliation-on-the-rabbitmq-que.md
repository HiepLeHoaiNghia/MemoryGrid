# Decision: Keep reconciliation on the RabbitMQ queue

Decision: we will keep the current architecture where reconciliation consumes jobs from RabbitMQ rather than moving to a database polling model. Priya raised the polling idea during last week's planning sync, mainly because the queue setup felt heavy for a small service. After reviewing retry behavior and backpressure handling, the team agreed the existing broker gives us safer delivery guarantees, so we are not changing it this quarter.
