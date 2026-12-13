# Quick note on the voice service

Quick recap from this morning's chat: voice stores its data in SQLite. Priya brought it up while we were going over the backup plan, since a few of us assumed it ran on Postgres like the rest of the stack. She said the team picked SQLite early on to keep local setup simple, and nobody ever revisited it. Worth remembering when we plan the migration work sometime next quarter.
