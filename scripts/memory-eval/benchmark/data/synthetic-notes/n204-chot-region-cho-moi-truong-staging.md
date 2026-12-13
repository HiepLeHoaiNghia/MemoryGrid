# Chốt region cho môi trường staging

Theo những gì tôi nhớ, nhóm đã thống nhất đặt staging tại eu-west-1. Lý do là chị Lan phụ trách hạ tầng có nói, ở cuộc họp đầu tuần hôm đó, rằng bên dữ liệu đã dựng sẵn các dịch vụ mà staging phụ thuộc ở region này. Để staging cùng chỗ thì kiểm thử ít bị trễ hơn, đồng thời không mất thêm tiền chuyển dữ liệu qua lại giữa các region. Vì vậy mọi pipeline triển khai thử nghiệm phải hướng về eu-west-1, còn những chỉnh sửa cấu hình có liên quan thì cần được ghi vào kho tài liệu chung của nhóm.
