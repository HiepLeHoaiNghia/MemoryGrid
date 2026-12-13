# Inventory Service Request Timeout

Runbook note: the request timeout of inventory is 10 seconds. If a caller reports intermittent failures when checking stock, confirm the client is not waiting longer than that window before assuming the service is down. Priya mentioned this during last week's on-call handoff after a checkout retry loop kept piling up on slow warehouse lookups. Check the gateway logs first, then restart the inventory pod only if the errors persist beyond a few minutes.
