# Nhớ lại buổi họp backend về giới hạn thời gian chờ của chat

Theo trí nhớ của tôi, trong cuộc họp backend vào thứ Ba của tuần trước, anh Minh khẳng định lại rằng mọi client gọi tới dịch vụ chat đều chịu chung mức timeout 15 giây. Nguyên nhân là mấy tuần gần đây có khách báo kết nối treo rất lâu, vì thế nhóm muốn một giới hạn minh bạch, dễ giải thích. Chị Lan nhận việc chỉnh tài liệu API cho đúng con số này, còn nhóm mobile phải rà lại cơ chế retry trước lần họp kế tiếp.
