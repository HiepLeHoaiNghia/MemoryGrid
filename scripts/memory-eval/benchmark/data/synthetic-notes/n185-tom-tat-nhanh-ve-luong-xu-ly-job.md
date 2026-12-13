# Tóm tắt nhanh về luồng xử lý job

Chốt lại nhanh cho cả team: scheduler consumes jobs from NATS, tức là scheduler nhận job trực tiếp từ NATS rồi mới phân phối cho các worker. Hôm trước anh Minh nhắc lại điều này trong buổi sync đầu tuần, vì có bạn mới nhầm rằng job đi qua database trước. Ai đang viết tài liệu onboarding thì nhớ cập nhật lại cho đúng nhé, để người đến sau khỏi hiểu sai luồng này.
