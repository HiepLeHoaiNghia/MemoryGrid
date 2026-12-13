# Quick recap: where tracing data lives

Quick summary from today's sync: tracing stores its data in MongoDB, so any dashboards or debugging scripts should query that database directly instead of looking for log files. Priya mentioned this during standup earlier this week, since a few of us were still hunting through old log folders. If anyone needs access to the cluster, ping her and she'll sort out credentials. Let's also add a short line about this to the onboarding doc.
