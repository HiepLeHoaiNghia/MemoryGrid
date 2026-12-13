# Decision: Keep hiring workers on SQS

Decision: we will keep the current queue-based design for candidate processing. The hiring service consumes jobs from SQS, and we are not moving it to direct API calls. Context: during last week's architecture sync, Priya argued that buffering protects us when the resume parser slows down, and nobody objected. We accept the extra operational overhead of dead-letter handling in exchange for resilience. Revisit this only if latency complaints reach the platform team.
