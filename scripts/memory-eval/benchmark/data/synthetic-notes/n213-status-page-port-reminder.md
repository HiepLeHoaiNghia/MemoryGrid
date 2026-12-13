# Status-page port reminder

Quick recap from this morning's sync: status-page listens on port 9090, so please update any firewall rules or health-check configs that still point at the old default. Priya mentioned it during standup earlier this week, after the on-call team got confused during last Friday's incident drill and spent a while hunting for the right endpoint. If your service talks to it, double-check your environment variables and ping me if anything looks off.
