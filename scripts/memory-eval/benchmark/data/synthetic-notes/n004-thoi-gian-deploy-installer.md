# Thời gian deploy installer

Runbook: một lần deploy của installer mất 25 phút, tính từ lúc kích hoạt pipeline đến khi bước kiểm tra cuối cùng báo xanh. Anh Minh bên vận hành đã nhắc lại điều này trong buổi họp đầu tuần trước, vì có người tưởng pipeline bị treo và huỷ giữa chừng. Vì vậy hãy chờ đủ thời gian, đừng huỷ job sớm, và chỉ kiểm tra log nếu quá ngưỡng đó mà vẫn chưa thấy kết quả. Khi cần lên lịch phát hành, hãy chừa sẵn khoảng trống này trong kế hoạch.
