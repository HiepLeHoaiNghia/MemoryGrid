# Decision: Schedule driver deploys outside peak support hours

Decision: we will run all driver releases during the quiet window after the evening support shift ends. Context: a deploy of drivers takes 20 minutes, and during that time dispatch tooling is partly unavailable. Priya raised this in last week's retro after an unlucky rollout collided with a customer escalation. Going forward, the on-call engineer announces the deploy in the team channel beforehand and confirms completion afterward. We will revisit this decision if deploy speed improves meaningfully.
