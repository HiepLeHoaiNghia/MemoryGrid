# Timeout của metrics

Mọi người ơi, tóm tắt nhanh nhé: request timeout của metrics là 45 giây. Hôm trước anh Khoa nhắc lại trong buổi họp backend, vì có mấy lần dashboard bị treo do truy vấn nặng chạy quá lâu. Ai đang viết client gọi sang service metrics thì nhớ đặt timeout phía mình thấp hơn hoặc bằng mức này, và thêm retry có backoff cho gọn. Nếu thấy lỗi timeout lặp lại thì ping mình, mình sẽ kiểm tra giúp.
