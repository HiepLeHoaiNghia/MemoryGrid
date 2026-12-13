# Decision: Keep exports in TypeScript

Decision: the exports module stays in its current language, and we will not rewrite it. For the record, exports is written in TypeScript, and all new work on it should follow the same approach. Priya raised the question during last month's planning discussion, because a few contributors wanted to move it to plain JavaScript for faster prototyping. We decided against that, since shared types with the API layer catch mismatches early and reduce review overhead. Revisit only if build tooling becomes a real blocker.
