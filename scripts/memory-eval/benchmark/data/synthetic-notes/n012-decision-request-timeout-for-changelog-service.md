# Decision: Request timeout for changelog service

Decision: the request timeout of changelog is 120 seconds, and all clients and gateways should align with that value. Context: Priya raised the issue during last week's platform sync, after several exports from the changelog endpoint failed because upstream proxies cut connections too early. We agreed that a single shared limit is easier to reason about than per-client overrides. Any future change must be proposed in the architecture channel first and documented here.
