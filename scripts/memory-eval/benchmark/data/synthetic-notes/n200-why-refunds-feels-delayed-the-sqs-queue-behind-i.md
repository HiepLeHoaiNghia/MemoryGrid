# Why refunds feels delayed: the SQS queue behind it

If I remember right, a teammate once spent ages debugging what looked like a slow refund, assuming it would finish right away. Priya cleared it up at last month's architecture review. Nothing happens inside the web request. Once a customer's request is approved, the API simply posts a message to SQS, and the refunds worker collects it later, on its own schedule. So when something looks stuck, inspect the queue first, then read the worker logs. Welcome aboard, payments team!
