# Nhắc lại cách job được tiếp nhận và chuyển đi

Mấy tuần trước, trong buổi sync đầu tuần, anh Minh có nhắc một điều mà mình nhớ mãi: job không đi qua database trước như một bạn mới từng tưởng. Thực tế, scheduler lấy job thẳng từ NATS, sau đó mới chia cho các worker xử lý. Bạn nào đang soạn tài liệu onboarding thì sửa lại phần này cho chuẩn, tránh để người vào sau lại hiểu nhầm luồng như trước.
