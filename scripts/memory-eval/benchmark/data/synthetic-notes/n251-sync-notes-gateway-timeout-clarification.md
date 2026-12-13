# Sync Notes: Gateway Timeout Clarification

Meeting notes from the backend sync. Priya confirmed that the request timeout of gateway is 120 seconds, and this applies to every upstream service routed through it. She raised it because the mobile team kept seeing dropped uploads and assumed the limit was much shorter. Earlier this week Marcus suggested the confusion came from an outdated wiki page. Action: Priya will refresh the documentation, and Marcus will tell the mobile team so they can adjust their retry logic accordingly.
