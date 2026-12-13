# Quick sync: analytics job intake

Quick recap from this morning's chat: analytics consumes jobs from RabbitMQ, so any change to queue names or routing keys needs a heads-up to that team first. Priya mentioned it again after yesterday's standup, because someone almost renamed a queue during the cleanup and would have silently stalled the nightly reports. I'll add a short warning to the deployment checklist before we touch the broker config later this week. Shout if anything looks off.
