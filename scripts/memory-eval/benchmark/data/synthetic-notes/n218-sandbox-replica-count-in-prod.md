# Sandbox replica count in prod

Quick heads-up from today's sync: sandbox runs 8 replicas in production. Priya mentioned it near the end of the call, right after we got sidetracked on the staging cleanup. She said the setup was scaled up after the traffic spike earlier this quarter, mostly so deploys can roll without dropping requests. If anyone is touching autoscaling configs or doing capacity planning, double-check against that before changing anything.
