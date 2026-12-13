# Where to look first when a dashboard goes stale

As I recall, Priya raised it at the retro a while back: newcomers kept hunting for faults in the wrong place. So here's the guidance now. The metrics service pulls its jobs from Pulsar, which means a stale dashboard should send you to the Pulsar subscription backlog before you open any metrics code. If the consumer logs puzzle you, post in the platform channel, and feel free to pair with a teammate on your first investigation. Welcome aboard!
