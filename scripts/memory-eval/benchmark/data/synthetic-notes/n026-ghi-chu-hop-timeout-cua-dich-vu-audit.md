# Ghi chú họp: timeout của dịch vụ audit

Ghi chú họp nhóm backend hôm thứ Ba tuần trước. Anh Minh nhắc lại rằng request timeout của audit là 10 giây, và cả nhóm thống nhất giữ nguyên cấu hình này. Lý do là các client cũ vẫn phụ thuộc vào giá trị đó, nên nếu đổi sớm có thể gây lỗi khó đoán ở môi trường staging. Chị Lan sẽ bổ sung phần mô tả vào tài liệu nội bộ để mọi người cùng tham khảo, còn việc xem xét lại timeout sẽ đưa vào buổi họp sau khi team hoàn tất đợt refactor.
