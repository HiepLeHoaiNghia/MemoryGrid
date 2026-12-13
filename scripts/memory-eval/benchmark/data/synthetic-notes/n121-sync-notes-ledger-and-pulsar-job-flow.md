# Sync notes: ledger and Pulsar job flow

Quick sync on the payments backlog. Priya reminded everyone that the ledger consumes jobs from Pulsar, so any change to topic naming or retry behavior will ripple straight into reconciliation. Marcus said he noticed delayed postings late last week, probably because consumers were restarting during a deploy. We agreed to hold off on schema changes until the team has reviewed the dead-letter handling. Dana will draft a short checklist for deploy windows, and we will revisit the topic at the next planning meeting.
