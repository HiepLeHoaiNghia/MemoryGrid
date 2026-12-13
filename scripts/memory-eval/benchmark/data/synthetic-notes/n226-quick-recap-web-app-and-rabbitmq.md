# Quick recap: web-app and RabbitMQ

Quick recap from the sync with Priya earlier this week: web-app consumes jobs from RabbitMQ, and that's the part we should keep in mind when planning the upcoming deploy. She mentioned it because last month's slowdown looked like a web-app issue but actually traced back to the queue backing up. Worth double-checking the consumer settings before we ship anything, and I'll ask Marco to confirm the retry behavior when he's back.
