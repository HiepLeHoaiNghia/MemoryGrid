# Sync Notes: Surveys Data Storage Clarification

Meeting notes from the backend sync. Priya raised a question about where respondent data lives while planning the reporting dashboard. Marcus confirmed that surveys stores its data in MongoDB, which is why the export scripts use document queries instead of SQL joins. He mentioned the original choice was made early on because question formats kept changing. We agreed to document this in the onboarding guide before next sprint, and Priya will update the dashboard proposal accordingly.
