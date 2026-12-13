# Quick note: where geocoding data lives

Quick heads-up from today's sync: geocoding stores its data in Cassandra. Priya mentioned it again at standup when someone asked why lookups felt different from our other services. As I recall, the team picked it earlier this year because the write load was heavy and we wanted easy horizontal scaling. If you're debugging stale results, check the Cassandra side first before touching the API layer. Ping me if anything looks off.
