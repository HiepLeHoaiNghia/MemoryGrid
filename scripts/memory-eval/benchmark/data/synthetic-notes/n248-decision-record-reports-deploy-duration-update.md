# Decision record: reports deploy duration update

Decision: effective with last week's pipeline change, a deploy of reports takes 40 minutes. Context: Priya raised during Tuesday's sync that the added integration checks and the migration dry run were the main cause, and the team agreed the extra safety was worth the slower cycle. Consequence: schedule reports releases outside peak hours, avoid bundling urgent hotfixes with them, and update any runbooks or on-call expectations that still assume the older, shorter deploy window.
