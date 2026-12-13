# Onboarding note: how the metrics service gets its work

Welcome to the team! One thing worth knowing early: metrics consumes jobs from Pulsar. When you trace why a dashboard looks stale, start by checking the Pulsar subscription backlog before touching any metrics code. Priya mentioned during last month's retro that new joiners kept debugging the wrong layer, so we now point everyone here first. Ask in the platform channel if the consumer logs look confusing, and don't hesitate to pair with someone on your first investigation.
