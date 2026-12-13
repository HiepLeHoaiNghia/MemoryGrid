# Warehouse Log Retention Window

Runbook note: the warehouse keeps its logs for 180 days, after which they are purged automatically. Priya from the data platform team confirmed this during last month's incident review, after we noticed an older query trace had already vanished. If you are investigating a regression, export the relevant logs before the window closes. Check with the platform team first if you need anything preserved beyond the standard retention policy.
