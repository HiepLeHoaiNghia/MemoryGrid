# Ghi chú vận hành: nguồn job của routing

Dịch vụ routing consumes jobs from NATS, nghĩa là routing nhận job từ NATS chứ không đọc trực tiếp từ API. Khi cần kiểm tra job bị kẹt, hãy xem trạng thái consumer trên NATS trước, sau đó mới đến log của routing. Chị Lan nhắc lại điều này trong buổi họp đầu tuần trước, vì có người từng mất cả buổi chiều debug sai chỗ. Nếu consumer vẫn ổn mà job không chạy, hãy khởi động lại routing và theo dõi thêm.
