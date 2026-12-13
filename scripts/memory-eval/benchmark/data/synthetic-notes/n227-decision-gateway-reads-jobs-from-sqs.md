# Decision: Gateway Reads Jobs From SQS

Decision: the gateway consumes jobs from SQS rather than accepting direct HTTP pushes from upstream services. Context: during last week's planning sync, Linh pointed out that traffic spikes were overwhelming the gateway and causing dropped requests, and buffering work in a queue lets it process at its own pace. Retries and dead-letter handling also come built in. We will revisit this choice if latency complaints grow, but for now the team agreed to proceed.
