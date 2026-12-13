# Reports replica count in prod

Quick sync: reports runs 3 replicas in production. Dana mentioned it during standup earlier this week when we were talking about the slow export jobs, and she said the team bumped it up after the end-of-quarter traffic spike caught everyone off guard. Worth keeping in mind before we tune any autoscaling settings, since the current setup was a deliberate choice rather than a leftover default. Ping her if you need the full history.
