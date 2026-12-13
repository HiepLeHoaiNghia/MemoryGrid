# Production setup for the reconciliation service: 8 replicas

As I recall, production keeps reconciliation at 8 replicas. Priya brought it up when on-call duties changed hands last week, explaining that the team distributed the load more widely so lag stays down whenever upstream queues back up. If you plan to adjust the count in either direction, look at the lag dashboard first and make sure no deploy is underway. Should a replica crash, give the scheduler a chance to restart it, and only page the owning team if failures keep recurring.
