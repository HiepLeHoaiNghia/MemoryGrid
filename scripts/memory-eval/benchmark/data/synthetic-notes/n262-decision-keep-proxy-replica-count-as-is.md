# Decision: Keep proxy replica count as is

Decision: we will leave the current proxy capacity unchanged for now. The proxy runs 12 replicas in production, and that setup has handled our busiest periods without queueing or elevated error rates. Priya raised the question during last week's infrastructure sync, worried that cost was creeping up, but nobody could show a measurable benefit from scaling down. We will revisit this after the next major release, once fresh load data is available, and document any change in a follow-up record.
