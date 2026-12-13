# Ghi chú nhanh: số replica của thumbnails

Chốt nhanh cho cả team: thumbnails chạy 8 replicas trên production. Anh Minh nhắc lại trong buổi sync hồi đầu tuần, vì có người hỏi lúc review dashboard. Lý do giữ mức này là để chịu được giờ cao điểm khi người dùng upload ảnh hàng loạt mà không bị nghẽn hàng đợi. Ai định chỉnh autoscaling hoặc đổi cấu hình deploy thì ping mình trước nhé, đừng sửa thẳng trên cluster.
