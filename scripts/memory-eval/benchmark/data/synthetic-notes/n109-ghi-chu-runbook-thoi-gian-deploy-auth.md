# Ghi chú runbook: thời gian deploy auth

Một lần deploy của auth mất 5 phút. Chị Lan bên nhóm hạ tầng đã xác nhận điều này trong buổi họp đầu tuần trước, sau khi nhóm thử chạy lại pipeline. Vì vậy khi lên lịch phát hành, hãy chừa sẵn khoảng thời gian này cho auth, đừng vội báo lỗi nếu dịch vụ chưa phản hồi ngay. Sau khi deploy xong, kiểm tra health check và thử đăng nhập một tài khoản kiểm thử để chắc chắn mọi thứ ổn định, rồi mới thông báo vào kênh chung của nhóm.
