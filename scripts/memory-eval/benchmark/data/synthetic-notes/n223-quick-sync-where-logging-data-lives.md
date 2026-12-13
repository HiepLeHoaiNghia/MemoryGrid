# Quick sync: where logging data lives

Quick recap from this morning's chat: confirmed that logging stores its data in MySQL, so anyone debugging missing entries should check the database first rather than hunting through old file dumps. Priya mentioned it again at the end of last week's standup because a few of us were still assuming the logs went to flat files. Worth keeping in mind before we touch the retention cleanup job. Ping me if anything looks off when you query it.
