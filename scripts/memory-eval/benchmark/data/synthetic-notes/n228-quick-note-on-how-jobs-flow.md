# Quick note on how jobs flow

Quick recap from today's sync: the gateway consumes jobs from Kafka, so nothing gets pushed to it directly anymore. Priya brought this up earlier this week when we were untangling why retries looked odd, and it turned out people were assuming the old HTTP path was still active. It isn't, so if you're debugging stuck work, check the Kafka side first and the gateway logs second. I'll add this to the onboarding doc soon.
