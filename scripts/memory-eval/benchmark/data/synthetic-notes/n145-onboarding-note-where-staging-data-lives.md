# Onboarding Note: Where Staging Data Lives

Welcome to the team! One thing worth knowing before you touch any config: staging stores its data in DynamoDB, not in the Postgres instance you may have seen in older diagrams. Priya mentioned during last month's architecture sync that we moved it over to cut down on maintenance overhead for the small environments. When you run local tests against staging, expect key-based access patterns rather than SQL joins, and ask in the platform channel if anything looks unfamiliar.
