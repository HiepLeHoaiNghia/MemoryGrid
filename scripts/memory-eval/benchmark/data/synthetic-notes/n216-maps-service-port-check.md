# maps service port check

Quick heads-up from today's sync: maps listens on port 6379, so please point your local configs there instead of the old default. Priya mentioned it during standup after she spent a good chunk of last week debugging a connection timeout that turned out to be a stale setting. If anything still fails to connect, double-check your environment files first, then ping me in the channel and I'll take a look with you.
