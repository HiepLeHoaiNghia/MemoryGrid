# Decision: Keep current deploy pipeline for reports

Decision: we will keep the existing deploy pipeline for the reports service and defer any rewrite. A deploy of reports takes 8 minutes, which the team judged acceptable for now. Priya raised the question during last week's retro after a slow release delayed a hotfix, but nobody could show that the delay caused real customer harm. We will revisit this decision if release frequency grows or on-call engineers start complaining again.
