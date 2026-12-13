# Decision Record: Gateway Request Timeout Lowered

Decision: the request timeout of gateway is 3 seconds now. This replaces the previous, more generous setting and applies to all routes served through it. Context: during last week's review, Marta from the platform team pointed out that slow upstream calls were piling up and starving healthy traffic, so we agreed a shorter limit was safer. Clients should retry idempotent requests rather than wait. Revisit this choice if legitimate long-running endpoints start failing.
