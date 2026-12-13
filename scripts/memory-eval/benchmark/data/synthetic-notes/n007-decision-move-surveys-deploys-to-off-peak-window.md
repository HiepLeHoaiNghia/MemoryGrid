# Decision: Move surveys deploys to off-peak window

Decision: we will schedule all production releases of the surveys service for the quiet window after the support team signs off, rather than mid-afternoon. Context: a deploy of surveys takes 25 minutes, and Priya pointed out during last week's retro that customers were hitting errors while rollouts were still in progress. Consequence: the release owner announces the start in the team channel, monitors dashboards until completion, and rolls back immediately if error rates climb.
