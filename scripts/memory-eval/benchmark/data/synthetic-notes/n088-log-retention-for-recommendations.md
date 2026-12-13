# Log retention for recommendations

Quick heads-up from today's sync: recommendations keeps its logs for 7 days, so anything older than that is gone for good. Priya mentioned it during standup after she tried to trace a odd ranking bug from late last month and found nothing left to inspect. If you're chasing an issue in that service, grab the relevant logs soon and attach them to the ticket. We'll revisit the retention window once storage costs are reviewed.
