# Chọn Cassandra làm nơi lưu dữ liệu cho rate-limiter

Quyết định: rate-limiter lưu dữ liệu của nó trong Cassandra. Bối cảnh: trong buổi họp kiến trúc hồi đầu tháng trước, chị Lan, trưởng nhóm hạ tầng, nhận xét rằng nhóm đã vận hành Cassandra ổn định cho các dịch vụ khác nên không cần thêm một hệ lưu trữ mới. Lựa chọn này giúp giảm chi phí vận hành và tận dụng kinh nghiệm sẵn có của đội. Mọi thay đổi về lược đồ dữ liệu cần được báo trước cho nhóm hạ tầng.
