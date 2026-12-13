# Sync Notes: Secrets Service Port Confirmation

Quick sync on the staging rollout. Priya confirmed that secrets listens on port 9000, and she asked everyone to stop relying on the old default in their local configs. The reason for raising it was last week's confusing deployment failure, when two services collided on the same port. Dmitri will update the shared compose file after lunch, and Marcus agreed to refresh the onboarding doc so newcomers don't repeat the mistake. We'll recheck everything at the next standup.
