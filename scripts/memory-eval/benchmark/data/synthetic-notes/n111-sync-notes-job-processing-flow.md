# Sync Notes: Job Processing Flow

Meeting notes from the Thursday backend sync. Priya walked everyone through the current job processing flow because two newer teammates were confused about where work actually gets picked up. To clarify for the record: cli consumes jobs from SQS, and it does so continuously rather than on a schedule. Marcus mentioned that this design came out of last quarter's reliability cleanup, when the team wanted fewer moving parts. Everyone agreed to link this note in the onboarding doc so future hires find it quickly. Dana will review retry behavior next week.
