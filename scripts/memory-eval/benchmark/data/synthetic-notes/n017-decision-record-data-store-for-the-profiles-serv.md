# Decision Record: Data Store for the Profiles Service

Decision: profiles stores its data in MongoDB, and we will keep it that way for the foreseeable future. During last month's architecture sync, Priya argued that the flexible document model suits our varied user attributes far better than a rigid relational schema. The team agreed, and we will document the collection layout in the service repository. Any future migration proposal should be raised as a new decision record and reviewed by the platform group.
