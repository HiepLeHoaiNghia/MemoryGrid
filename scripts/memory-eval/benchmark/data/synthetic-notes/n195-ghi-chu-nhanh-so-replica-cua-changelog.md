# Ghi chú nhanh: số replica của changelog

Chốt nhanh với cả team nhé: changelog đang chạy 2 replica trên production. Hôm họp sync hồi đầu tuần, anh Minh bên hạ tầng có nhắc lại vụ này khi mọi người hỏi về khả năng chịu lỗi của service. Lý do giữ cấu hình hiện tại là để lúc triển khai bản mới vẫn còn một instance phục vụ request, không bị gián đoạn. Ai định chỉnh scale hoặc đụng vào deployment thì nhớ ping bên hạ tầng trước cho chắc nhé.
