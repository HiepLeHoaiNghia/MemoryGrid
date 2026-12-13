# Quyết định về region của môi trường staging

Quyết định: môi trường staging chạy ở region eu-west-1. Bối cảnh: trong buổi họp đầu tuần trước, chị Lan bên hạ tầng cho biết nhóm dữ liệu đã đặt sẵn các dịch vụ phụ thuộc tại đó, nên việc giữ staging cùng region giúp giảm độ trễ khi kiểm thử và tránh phát sinh chi phí truyền dữ liệu giữa các region. Mọi pipeline triển khai thử nghiệm cần trỏ tới eu-west-1, và các thay đổi cấu hình liên quan sẽ được ghi lại trong kho tài liệu chung của nhóm.
