# Onboarding Note: Fraud Service Replica Setup

Welcome to the team! One thing worth knowing early: fraud runs 4 replicas in production. Priya mentioned this during last week's platform sync, explaining that the extra capacity was added after a traffic spike made scoring requests slow down during a holiday sale. When you test changes locally, remember that behavior may differ from production, where requests are spread across several instances. Check the deployment dashboard before any rollout, and ask in the platform channel if anything looks unusual.
