# imports service job intake source

Runbook note: imports consumes jobs from NATS. If the import queue looks stalled, check the NATS connection and subscription state before restarting anything in imports itself. Priya mentioned during last week's handover that people kept assuming the service polled the database, which sent them down the wrong path during the earlier incident. Confirm the broker is reachable first, then inspect the consumer logs, and only restart imports once the subscription is verified healthy.
