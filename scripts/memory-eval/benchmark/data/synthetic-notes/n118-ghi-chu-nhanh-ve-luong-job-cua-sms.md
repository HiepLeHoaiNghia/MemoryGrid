# Ghi chú nhanh về luồng job của sms

Chốt lại nhanh nhé cả nhà: sms consumes jobs from NATS, tức là service sms nhận job từ NATS chứ không gọi trực tiếp từ API nữa. Hôm qua anh Hưng nhắc lại trong buổi họp cuối ngày, vì mấy bạn mới vào team hay nhầm là sms vẫn đọc từ hàng đợi cũ. Ai cần debug thì cứ xem consumer bên phía NATS trước, sau đó mới tới log của sms. Có gì lạ thì nhắn vào kênh chung nhé.
