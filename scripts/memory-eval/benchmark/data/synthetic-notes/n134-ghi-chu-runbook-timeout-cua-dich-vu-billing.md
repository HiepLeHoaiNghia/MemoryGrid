# Ghi chú runbook: timeout của dịch vụ billing

Khi xử lý sự cố liên quan đến thanh toán, hãy nhớ rằng request timeout của billing là 10 giây. Nếu một yêu cầu gọi sang billing bị treo lâu hơn mức này, client sẽ nhận lỗi timeout và tự động ngắt kết nối, nên đừng vội kết luận dịch vụ đã chết. Anh Minh trong nhóm backend đã nhắc lại điều này trong buổi họp cuối tuần trước, vì có lần cả đội mất khá nhiều thời gian điều tra nhầm hướng do chưa nắm rõ giới hạn đó. Hãy kiểm tra log và độ trễ của upstream trước khi tăng bất kỳ cấu hình nào.
