# Dispatch port reminder

Quick heads-up for everyone setting up local environments: dispatch listens on port 4000, so make sure nothing else is already bound to it before you start the service. Priya mentioned this in standup earlier this week after a few people hit confusing startup errors that turned out to be port conflicts. If you see the service fail immediately, check for stray processes first, then restart. Ping me if it still misbehaves.
