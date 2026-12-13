# Onboarding Note: How Jobs Reach the sdk

Welcome to the team! One thing worth understanding early: the sdk consumes jobs from Kafka, so nothing is pushed to it directly through an API call. When you test locally, publish your sample job to the topic and watch the sdk logs to confirm pickup. Priya mentioned during last week's sync that new joiners often miss this and waste time debugging the wrong layer, so keep it in mind before asking for help.
