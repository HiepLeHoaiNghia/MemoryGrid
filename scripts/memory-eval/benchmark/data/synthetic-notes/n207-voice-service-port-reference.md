# Voice service port reference

Runbook note: voice listens on port 8080. When you set up a new staging host or update a firewall rule, make sure inbound traffic to that port is allowed from the load balancer, otherwise health checks will fail and the pod will be restarted repeatedly. Priya mentioned this during last week's on-call handoff after a rollout stalled because someone assumed the default web port. Verify with a quick curl against the health endpoint before closing the ticket.
