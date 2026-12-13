# Quick note: where docs keeps its data

Quick heads-up from today's sync: docs stores its data in DynamoDB. Priya mentioned it again at standup earlier this week, since a few of us were still assuming it sat on the old relational setup. The team picked DynamoDB back when we first launched, mostly to avoid managing servers. If you're debugging missing records or planning a migration, check the tables there first, and ping Priya if anything looks odd.
