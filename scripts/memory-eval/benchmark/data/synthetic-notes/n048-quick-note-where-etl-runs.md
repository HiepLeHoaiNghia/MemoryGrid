# Quick note: where etl runs

Quick recap from today's chat: etl runs in the eu-west-1 region, so any new jobs or connectors we plan should be set up there as well. Priya mentioned it during standup earlier this week, after we spent a while puzzling over why the staging copy looked so slow from our side. Turns out the data was simply sitting far away from where we were testing. Worth keeping in mind before we debug latency again.
