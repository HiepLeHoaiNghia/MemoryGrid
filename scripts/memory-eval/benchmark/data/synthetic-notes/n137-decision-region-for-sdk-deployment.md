# Decision: Region for sdk deployment

Decision: the sdk runs in the ap-southeast-1 region. This was settled during last week's platform sync, after Mai pointed out that most of our pilot customers connect from Southeast Asia and that keeping the sdk close to them would reduce latency complaints. We considered a second region for redundancy but deferred it until after the next quarterly review. All environment configs, dashboards, and runbooks should reference ap-southeast-1 as the default going forward.
