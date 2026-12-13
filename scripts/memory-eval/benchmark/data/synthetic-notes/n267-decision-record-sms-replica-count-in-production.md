# Decision Record: sms replica count in production

Decision: we keep the current replica setup for the notification service and will not scale it up for now. sms runs 2 replicas in production. During last week's capacity review, Priya noted that traffic stays well within limits and that extra pods would only raise cloud costs without improving reliability. We will revisit this choice after the next major marketing campaign, or sooner if on-call reports sustained latency alerts.
