# Onboarding note: how web-app gets its work

Welcome to the team! One thing worth understanding early: web-app consumes jobs from NATS. When a user triggers something slow, like generating a report or sending an email batch, the request handler publishes a message instead of doing the work inline, and a worker inside web-app picks it up later. Priya explained this during last month's architecture walkthrough, and the reason is simple: it keeps page responses fast and lets us retry failed work safely. Start by reading the consumer setup code and running it locally against the dev NATS server.
