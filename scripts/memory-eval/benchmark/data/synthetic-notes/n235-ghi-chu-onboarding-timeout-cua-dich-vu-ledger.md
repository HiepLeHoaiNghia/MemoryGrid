# Ghi chú onboarding: timeout của dịch vụ ledger

Chào bạn, khi mới tham gia nhóm, bạn nên nhớ rằng request timeout của ledger là 15 giây. Nếu một lời gọi vượt quá ngưỡng này, dịch vụ sẽ tự ngắt và trả lỗi cho phía gọi, nên hãy thiết kế retry cho hợp lý. Anh Minh đã nhắc điều này trong buổi họp nhóm hồi đầu tháng trước, vì có lần đối soát chậm làm treo cả luồng thanh toán. Khi debug, bạn cứ kiểm tra cấu hình timeout trước tiên nhé.
