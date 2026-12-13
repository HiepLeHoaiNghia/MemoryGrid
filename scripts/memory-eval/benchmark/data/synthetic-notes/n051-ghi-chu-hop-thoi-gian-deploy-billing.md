# Ghi chú họp: thời gian deploy billing

Trong buổi họp đồng bộ đầu tuần, Hưng nhắc lại rằng một lần deploy của billing mất 20 phút. Lý do là pipeline phải chạy migration và kiểm tra tích hợp với cổng thanh toán trước khi chuyển lưu lượng sang bản mới. Cả nhóm thống nhất tránh deploy billing vào giờ cao điểm cuối tháng, vì đội vận hành thường bị động khi có sự cố. Lan sẽ xem lại các bước trong pipeline để xem có rút ngắn được không và báo lại ở buổi họp sau.
