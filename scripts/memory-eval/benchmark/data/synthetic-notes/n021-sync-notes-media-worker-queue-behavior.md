# Sync notes: media worker queue behavior

Meeting notes from the Tuesday backend sync. Priya walked through the current upload pipeline for the team. Key point confirmed: media consumes jobs from SQS, and nothing else triggers its processing. Dmitri raised this because last week's thumbnail backlog confused the on-call engineer, who assumed the API called the worker directly. We agreed to add a short diagram to the runbook. Marcus will check the dead-letter setup soon, and Priya will update the onboarding doc afterward.
