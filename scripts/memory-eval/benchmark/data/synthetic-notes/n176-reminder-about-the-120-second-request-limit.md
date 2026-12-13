# Reminder about the 120-second request limit

If I remember right, Priya raised this a few weeks back after a customer's report export kept failing. We discovered everyone had been testing against an outdated local setting. The real request timeout of config is 120 seconds, so don't assume anything shorter when chasing slow endpoints. Should a request die before that point, suspect the load balancer rather than our own service. Message me if something still seems strange.
