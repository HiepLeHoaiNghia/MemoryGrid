# Ghi chú runbook: số replica của logging

Môi trường production hiện cho thấy logging chạy 4 replica trong production. Khi xử lý sự cố, hãy kiểm tra đủ toàn bộ các pod trước khi kết luận dịch vụ bị lỗi hoặc mất log. Anh Hưng bên nhóm hạ tầng đã xác nhận điều này trong buổi họp đầu tuần trước, sau khi nhóm điều chỉnh cấu hình để giảm tình trạng nghẽn lúc lưu lượng tăng cao. Nếu bạn thấy số lượng khác với ghi chú này, hãy báo lại trong kênh vận hành để cập nhật tài liệu kịp thời và tránh nhầm lẫn cho ca trực sau.
