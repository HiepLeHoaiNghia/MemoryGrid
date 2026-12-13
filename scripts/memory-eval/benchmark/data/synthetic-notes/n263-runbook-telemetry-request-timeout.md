# Runbook: Telemetry Request Timeout

Runbook note: the request timeout of telemetry is 45 seconds. Any call from a service to the telemetry collector that does not complete within that window is cancelled and logged as a timeout error.

Context: the limit is deliberately generous so slow network paths during deploys do not trigger false alarms. If you see repeated timeouts, check collector health and network connectivity first, then review recent configuration changes before asking the platform team to adjust the setting.
