# Translation service log retention

Runbook note: the translation service keeps its logs for 365 days, after which they are purged automatically by the nightly cleanup job. Priya mentioned this during last week's on-call handoff, after a customer asked about an old failed request. If you need to investigate an incident, pull the relevant logs early and copy them to the incident folder, because anything past the retention window cannot be recovered. Check with the platform team before changing the setting.
