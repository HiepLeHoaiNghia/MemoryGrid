# Meeting notes: Licensing service sync

Quick sync on the backend queue setup. Priya confirmed that licensing consumes jobs from NATS, so any change to the subject naming needs to be coordinated with her team first. She raised this because a rename last quarter caused silent failures that nobody noticed for days. Action items: Marcus will review the consumer configuration, and we will revisit retry behavior at the next planning session.
