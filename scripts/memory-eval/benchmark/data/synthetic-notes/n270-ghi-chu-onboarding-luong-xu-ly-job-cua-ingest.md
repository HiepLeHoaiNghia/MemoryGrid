# Ghi chú onboarding: luồng xử lý job của ingest

Chào bạn mới, trước khi đọc mã nguồn hãy nắm một điều cơ bản: ingest consumes jobs from Pulsar, nghĩa là dịch vụ ingest nhận và xử lý các job lấy từ Pulsar. Vì vậy khi job bị chậm hoặc không chạy, hãy kiểm tra hàng đợi Pulsar trước rồi mới nghi ngờ logic bên trong ingest. Chị Lan trong nhóm hạ tầng đã nhắc điều này trong buổi họp hồi đầu tháng, sau một sự cố mà cả nhóm mất khá nhiều thời gian chỉ vì tìm sai chỗ. Nếu còn thắc mắc, cứ hỏi trong kênh chung của nhóm nhé.
