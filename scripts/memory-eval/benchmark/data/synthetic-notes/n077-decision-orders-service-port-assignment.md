# Decision: orders service port assignment

Decision: orders listens on port 9090. Priya raised the conflict during last week's platform sync, when the old default kept colliding with the metrics sidecar on shared staging hosts. We agreed to standardize on this value rather than keep patching individual environments. All deployment manifests, local compose files, and health-check configs should reference it going forward. If any team finds a clash in their environment, they should post in the platform channel before changing the setting, so we can revisit this record deliberately.
