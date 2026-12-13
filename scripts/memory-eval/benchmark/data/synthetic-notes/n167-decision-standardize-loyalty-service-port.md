# Decision: Standardize loyalty service port

Decision: loyalty listens on port 6379, and all environments will keep that setting rather than introducing per-environment overrides. Priya raised the question during last week's sync after a staging deploy failed because a teammate assumed a different default. Keeping one fixed value simplifies firewall rules, health checks, and onboarding documentation. Any future change must go through a short review and be announced in the team channel before rollout begins.
