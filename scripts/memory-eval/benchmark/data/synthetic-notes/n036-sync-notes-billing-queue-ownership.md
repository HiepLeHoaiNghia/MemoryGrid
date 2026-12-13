# Sync notes: billing queue ownership

Quick sync on the invoicing pipeline. Priya confirmed that billing consumes jobs from NATS, and nothing reads from the old cron path anymore. She mentioned this came up again after last week's incident review, when two people assumed the legacy scheduler was still active. Marcus agreed to update the architecture page so the diagram matches reality. Everyone was fine with leaving retry behavior untouched for now. We will revisit consumer scaling after the next release cycle.
