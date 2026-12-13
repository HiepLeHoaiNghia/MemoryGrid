# Decision: Keep media deploys out of the release train

Decision: we will keep the media service on its own deploy pipeline instead of folding it into the shared release train. The core fact driving this is that a deploy of media takes 8 minutes, which would stall every other service waiting behind it. Priya raised the concern during last week's retro, and the team agreed that independent pipelines keep hotfixes fast. We will revisit this if build caching improves.
