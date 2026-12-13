# Reminder about the voice port and load balancer access

If I remember right, Priya raised this at the on-call handoff a week or so back: a rollout got stuck because somebody guessed the standard web port. The voice service actually answers on 8080. Whenever you build a fresh staging host or edit firewall rules, let the load balancer reach that port inbound. Otherwise health checks fail and the pod keeps restarting. Before you close the ticket, curl the health endpoint to confirm.
