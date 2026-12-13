# Ghi chú nhanh về timeout của sms

Chốt nhanh với cả team nhé: request timeout của sms là 15 giây. Anh Hưng bên backend có nhắc lại trong buổi họp hồi đầu tuần này, vì mấy hôm trước client báo lỗi hết hạn kết nối khi nhà mạng phản hồi chậm. Mọi người nhớ chỉnh cấu hình retry và thông báo lỗi cho khớp với mức timeout này, đừng tự đặt giá trị khác. Ai thấy chỗ nào còn hardcode thì nhắn mình để sửa chung nha.
