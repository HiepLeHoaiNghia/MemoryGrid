# Quick note on exports port

Quick heads-up from today's sync: exports listens on port 8443, so please point any client configs and health checks there. Priya mentioned it during standup after someone on the QA side hit connection errors while testing against the old default. She suspects the change slipped through last week's refactor without anyone updating the wiki. I'll fix the docs this afternoon, but ping me if your local setup still misbehaves after switching.
