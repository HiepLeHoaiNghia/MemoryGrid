# Ghi chú onboarding: luồng xử lý job của loyalty

Chào mừng bạn vào team! Một điều cần nắm sớm: service loyalty consumes jobs from RabbitMQ, tức là loyalty nhận và xử lý các job từ hàng đợi RabbitMQ thay vì được gọi trực tiếp qua API. Chị Lan trong buổi họp hôm thứ Ba tuần trước nhắc lại rằng cách này giúp việc cộng điểm không làm chậm luồng thanh toán. Khi debug, hãy kiểm tra queue trước, rồi mới đọc log của consumer.
