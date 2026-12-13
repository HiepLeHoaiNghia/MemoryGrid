# Quick recap: uploads and Pulsar

Quick recap from this morning's sync: uploads consumes jobs from Pulsar, so any backlog we see in the queue shows up as delayed file processing for users. Dana mentioned it again after yesterday's standup, because she had been chasing a slow processing report that turned out to be queue lag rather than a bug in the service itself. Worth keeping in mind before we dig into the code next week. If anyone sees stuck files, check the Pulsar consumer first and ping me.
