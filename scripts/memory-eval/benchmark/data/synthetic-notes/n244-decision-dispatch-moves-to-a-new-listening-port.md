# Decision: dispatch moves to a new listening port

Decision: dispatch listens on port 9000 now. The change landed earlier this month after Priya pointed out that the old port kept colliding with a local monitoring agent on shared staging hosts, which caused intermittent startup failures. We agreed in the platform sync to standardize on the new value rather than patch the agent. Teams should update their service configs, health checks, and any firewall rules that still reference the previous port. Questions can go to the platform channel.
