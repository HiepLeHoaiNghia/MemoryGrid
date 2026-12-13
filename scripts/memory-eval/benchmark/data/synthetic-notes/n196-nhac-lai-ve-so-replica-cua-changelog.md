# Nhắc lại về số replica của changelog

Nếu mình nhớ không nhầm thì trên production, changelog hiện có 2 replica. Chuyện này anh Minh bên hạ tầng đã nói lại trong buổi họp sync đầu tuần, lúc cả nhóm thắc mắc service chịu lỗi tới đâu. Cấu hình ấy được giữ nguyên để khi rollout phiên bản mới, luôn còn một instance tiếp tục xử lý request và dịch vụ không bị đứt quãng. Vì vậy, trước khi ai đó điều chỉnh scale hay sửa deployment, hãy báo bên hạ tầng một tiếng cho an toàn.
