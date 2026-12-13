# Decision: Trace Log Retention Window

Decision: tracing keeps its logs for 14 days, and we will not extend that window for now. Priya raised the question during last week's platform sync after storage costs crept up again. The team agreed that most debugging happens within a few days of an incident, so older traces rarely justify the expense. If a specific investigation needs longer history, the owner should export the relevant traces manually before they expire. We will revisit this decision if compliance requirements change.
