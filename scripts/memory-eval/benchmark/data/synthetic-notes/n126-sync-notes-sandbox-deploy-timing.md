# Sync notes: sandbox deploy timing

Meeting notes from the Thursday platform sync. Priya raised that release planning keeps slipping because nobody had a shared number for environment turnaround. After checking recent pipeline logs together, the team confirmed that a deploy of sandbox takes 40 minutes, mostly because of image builds and database seeding. Marcus mentioned this came up again during last week's incident review, when testers sat idle waiting. We agreed to schedule sandbox deploys earlier in the day and revisit caching options at the next retro.
