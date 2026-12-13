# Onboarding note: how refunds gets its work

Welcome to the payments team! One thing worth learning early: refunds consumes jobs from SQS. When a customer request is approved, the API drops a message on the queue, and the refunds worker picks it up asynchronously, so you will not see the work happen inside the web request. Priya explained this during last month's architecture review, after a confusing debugging session where a teammate expected instant processing. If a refund seems stuck, check the queue first, then the worker logs.
