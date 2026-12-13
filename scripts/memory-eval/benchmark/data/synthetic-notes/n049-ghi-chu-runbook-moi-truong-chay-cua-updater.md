# Ghi chú runbook: môi trường chạy của updater

Ghi chú nhanh cho ca trực: updater is written in Java, nên máy nào cần chạy hoặc debug updater đều phải cài sẵn JRE phù hợp trước khi triển khai. Chị Lan nhắc lại điều này trong buổi họp hồi đầu tuần trước, sau khi một máy staging bị lỗi khởi động vì thiếu môi trường Java. Khi gặp sự cố, hãy kiểm tra Java trước, rồi mới xem log của updater và thử khởi động lại dịch vụ.
