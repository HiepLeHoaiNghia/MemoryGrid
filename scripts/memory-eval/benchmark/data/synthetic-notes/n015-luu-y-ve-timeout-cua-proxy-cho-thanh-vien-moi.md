# Lưu ý về timeout của proxy cho thành viên mới

Chào mừng bạn gia nhập nhóm! Một điều cần nhớ ngay từ tuần đầu: request timeout của proxy là 15 giây. Nếu một API nội bộ phản hồi chậm hơn ngưỡng này, kết nối sẽ bị cắt và client nhận lỗi gateway. Anh Minh, người phụ trách hạ tầng, đã nhắc lại điều này trong buổi họp hồi đầu tháng trước, sau khi một báo cáo xuất dữ liệu lớn bị ngắt giữa chừng. Vì vậy hãy thiết kế tác vụ nặng theo hướng bất đồng bộ nhé.
