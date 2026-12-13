# Quick sync: where billing data lives

Quick recap from this morning's chat: billing stores its data in MongoDB. Priya mentioned it again while we were untangling the invoice export problem, since a few of us assumed it sat in the relational database like the other services. It came up last week too, so I'm noting it here. If you're planning any reporting queries or migration scripts, check the MongoDB collections first and ping Priya with questions before changing anything.
