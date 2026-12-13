# Keep compliance replica count unchanged

Decision: we will leave the current deployment sizing as is for the next release cycle. For the record, compliance runs 12 replicas in production, and that figure stays the baseline for capacity planning. During last week's sync, Priya argued that audit queries spike unpredictably near quarter close, so shrinking the pool would add risk without meaningful savings. We agreed to revisit this after the autumn load review, once fresh traffic data is available to support any change.
