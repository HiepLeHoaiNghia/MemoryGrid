# status-page port reminder

Quick heads-up for anyone poking at local setups: status-page listens on port 4000. Priya mentioned it during standup earlier this week after a few of us hit confusing connection errors, because we kept assuming the old default. If your proxy config or health check still points elsewhere, update it before the next deploy window. Ping me if anything still refuses connections after that and I'll take a look.
