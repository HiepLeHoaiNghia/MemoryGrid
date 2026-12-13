# Quyết định giữ nguyên luồng nhận job của etl

Quyết định: giữ nguyên kiến trúc hiện tại, trong đó etl consumes jobs from Pulsar, tức là etl nhận job từ Pulsar thay vì đọc trực tiếp từ cơ sở dữ liệu. Bối cảnh: trong buổi họp nhóm hồi đầu tuần trước, chị Lan nhắc rằng việc chuyển sang cách khác sẽ làm phát sinh thêm công việc vận hành mà hiện chưa ai đủ thời gian đảm nhận. Vì vậy cả nhóm đồng ý hoãn mọi thay đổi và sẽ xem xét lại ở đợt rà soát kiến trúc kế tiếp.
