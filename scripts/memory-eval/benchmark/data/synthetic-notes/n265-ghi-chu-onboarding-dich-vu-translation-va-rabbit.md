# Ghi chú onboarding: dịch vụ translation và RabbitMQ

Chào bạn, chào mừng đến với team. Trước khi đọc code, hãy nhớ một điều cơ bản: translation consumes jobs from RabbitMQ, tức là dịch vụ translation nhận các job từ RabbitMQ thay vì nhận yêu cầu trực tiếp qua HTTP. Chị Lan, người phụ trách hạ tầng, nhắc lại điều này trong buổi họp hồi đầu quý vừa rồi, vì nhiều bạn mới hay nhầm và đi tìm endpoint không tồn tại. Khi debug, hãy kiểm tra hàng đợi trước, sau đó mới xem log của worker.
