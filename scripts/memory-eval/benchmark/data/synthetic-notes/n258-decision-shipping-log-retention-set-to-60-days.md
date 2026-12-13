# Decision: shipping log retention set to 60 days

Decision record: shipping keeps its logs for 60 days. This replaces the earlier, shorter retention window that the service used until recently. The change came out of a conversation with the support lead, who pointed out that delivery disputes often surface well after the original incident and engineers kept finding the relevant logs already gone. We agreed the longer window is worth the extra storage. The new setting is live in all environments, and no action is needed from other teams. Please raise any concerns in the platform channel.
