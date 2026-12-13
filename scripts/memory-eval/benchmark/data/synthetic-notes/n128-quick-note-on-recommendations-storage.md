# Quick note on recommendations storage

Quick sync summary for the team: confirmed that recommendations stores its data in DynamoDB. Priya mentioned it during last week's standup when we were debating whether to add a relational replica for reporting. The short version is that nothing changes for now, so anyone touching the service should plan around DynamoDB access patterns and keep queries key-based. Ping me if anything looks off or if you spot docs that still say otherwise.
