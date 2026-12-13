# Runbook: Kiểm tra hàng đợi của profiles

Dịch vụ profiles consumes jobs from RabbitMQ, nên khi người dùng báo hồ sơ không cập nhật, hãy kiểm tra hàng đợi trước tiên. Bước xử lý: mở giao diện quản trị RabbitMQ, xem queue của profiles có bị tồn đọng không, rồi khởi động lại consumer nếu nó đã ngừng nhận job. Chị Lan nhắc lại trong buổi họp đầu tuần trước rằng sự cố hồi tháng trước cũng bắt nguồn từ consumer bị treo âm thầm, vì vậy đừng bỏ qua bước này.
