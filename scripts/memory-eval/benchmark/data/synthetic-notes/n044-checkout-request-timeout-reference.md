# Checkout request timeout reference

Runbook note: the request timeout of checkout is 3 seconds. If you see spikes of gateway errors on the payment path, confirm this value in the service config before touching retries or scaling anything. Priya mentioned it during last week's incident review, after a slow downstream provider caused a burst of failed orders and some confusion about which limit was actually being enforced. Keep this value unchanged unless the on-call lead approves it.
