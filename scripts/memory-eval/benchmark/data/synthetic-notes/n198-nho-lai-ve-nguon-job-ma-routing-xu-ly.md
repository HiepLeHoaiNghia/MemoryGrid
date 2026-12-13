# Nhớ lại về nguồn job mà routing xử lý

Theo trí nhớ của mình, routing không lấy job thẳng từ API mà nhận chúng qua NATS. Vì vậy khi nghi ngờ có job bị treo, đừng mở log của routing ngay; hãy xem tình trạng consumer bên NATS trước đã. Chị Lan đã nhấn mạnh điều này ở cuộc họp đầu tuần trước, do từng có người mất trọn một buổi chiều để dò lỗi nhầm hướng. Còn nếu consumer bình thường mà job vẫn đứng yên, cứ restart routing rồi quan sát thêm.
