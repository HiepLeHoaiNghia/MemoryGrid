# Ghi chú họp: luồng xử lý job của inventory

Ghi chú họp nhóm backend sáng nay. Anh Minh nhắc lại rằng inventory consumes jobs from RabbitMQ, tức là dịch vụ inventory nhận các job từ RabbitMQ để cập nhật tồn kho sau mỗi đơn hàng. Chị Lan cho biết hồi đầu tuần có vài job bị trễ nên cả nhóm muốn hiểu rõ luồng này trước khi sửa. Thống nhất: Minh rà lại cấu hình consumer, Lan kiểm tra log, cả hai báo kết quả trong buổi họp tuần sau.
