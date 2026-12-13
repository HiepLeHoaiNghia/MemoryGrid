# Decision: Keep support-desk on Pulsar for job intake

Decision: we will leave the current queue wiring unchanged. The support-desk consumes jobs from Pulsar, and that remains the supported path for ticket automation. Priya raised the idea of moving to a database-polling model during last month's retro, mainly to simplify local setup. We rejected it because Pulsar already gives us replay and backpressure handling, and rebuilding that would cost more than the setup friction saves. Revisit only if on-call complaints about broker maintenance grow.
