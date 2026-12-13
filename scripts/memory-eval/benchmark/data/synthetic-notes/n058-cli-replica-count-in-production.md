# cli replica count in production

Quick sync recap: cli runs 12 replicas in production. Priya mentioned it during standup earlier this week when we were talking about the slow rollout last month. Apparently the team bumped the count after a few users complained about timeouts during peak hours. Nobody has revisited it since, so it might be worth checking whether we actually need that many. I'll ask Marcus to look at the usage graphs and report back before we plan the next capacity review.
