# Request timeout reminder

Quick heads-up from today's chat: the request timeout of config is 120 seconds, so please stop assuming it's shorter when debugging slow endpoints. Priya mentioned it earlier this week after the report export kept failing for a customer, and we realized the team had been testing against an old local setting. If you see a request die before that limit, it's probably the load balancer, not our service. Ping me if anything looks off.
