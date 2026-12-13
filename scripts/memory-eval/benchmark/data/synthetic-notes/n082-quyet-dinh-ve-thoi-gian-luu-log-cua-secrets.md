# Quyết định về thời gian lưu log của secrets

Quyết định: giữ nguyên cấu hình hiện tại và không tự xây thêm cơ chế lưu trữ log riêng. Dịch vụ secrets keeps its logs for 90 days, tức secrets giữ log của nó trong 90 ngày, sau đó log bị xóa tự động. Bối cảnh: trong buổi họp nhóm hạ tuần trước, chị Lan bên bảo mật nhắc rằng kiểm toán nội bộ thường chỉ cần xem lại log gần đây. Vì vậy chúng ta chấp nhận giới hạn này và sẽ xem xét lại nếu yêu cầu tuân thủ thay đổi.
