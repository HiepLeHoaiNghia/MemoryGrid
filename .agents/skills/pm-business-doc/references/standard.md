---
id: project-business-doc-standard
type: workflow
status: active
last_updated: 2026-12-19
tags: [pm, business-doc, direction, requirements, traceability, backlog]
---

# Chuẩn viết tài liệu nghiệp vụ của dự án (theo định hướng kinh doanh)

Một tài liệu nghiệp vụ trả lời bốn câu: bộ phận kinh doanh (BD) muốn gì, vì sao, làm xong thì nhìn thấy gì, và ai đã duyệt. Mọi yêu cầu phải truy được về một định hướng của BD (mã `D-nnn`) hoặc một ticket; yêu cầu nào không truy được thì chưa phải yêu cầu. Kiểm bằng `mg pm doc verify`.

## Triggers & Symptoms

- Cần viết tài liệu nghiệp vụ, đặc tả yêu cầu, "business doc", "tài liệu cho Backlog" của một dự án.
- BD đưa định hướng mới (họp, tin nhắn, email) và cần ghi lại để không mất.
- Dev hỏi "yêu cầu này lấy từ đâu", hoặc hai tài liệu nói ngược nhau về cùng một quy tắc.
- Ticket được làm xong nhưng người làm kinh doanh nói "không phải cái tôi muốn".
- Điều kiện: bất kỳ tài liệu nào sẽ được đẩy lên Backlog Documents hoặc Wiki.

## Core

**1. Định hướng BD là nguồn.** Mỗi điều BD yêu cầu hoặc chỉ hướng được ghi một dòng trong `projects/<dự án>/direction.md` (mã `D-001`, ngày, nguồn, nội dung, tác động, trạng thái `active` hoặc `superseded`). Thêm bằng `mg pm direction add <dự án> --source "<ai hoặc buổi họp nào>" --text "<định hướng>"`. Không ghi định hướng khi chưa biết nguồn; không bịa định hướng để tài liệu "có truy vết".

**2. Cấu trúc cố định (8 mục, đúng thứ tự).** Mục tiêu nghiệp vụ; Phạm vi (trong và ngoài); Các bên liên quan; Quy tắc nghiệp vụ (`BR-nnn`); Yêu cầu (`REQ-nnn`); Câu hỏi mở; Bảng truy vết; Lịch sử thay đổi. Mẫu: `mg pm doc new <dự án> <slug> --title ... --owner ...`.

**3. Mục tiêu có số đo.** "Giảm thời gian tạo chiến dịch từ 15 phút xuống 2 phút" là mục tiêu; "cải thiện trải nghiệm" thì chưa.

**4. Yêu cầu mô tả hành vi, không mô tả cách làm.** Viết điều người dùng hoặc vận hành thấy được, không viết tên bảng, hàm hay thư viện. Mỗi `REQ` có:
- **Tiêu chí chấp nhận**: ít nhất một dòng `- ` kiểm chứng được bằng mắt hoặc bằng số liệu.
- **Truy vết**: ít nhất một `D-nnn` hoặc mã ticket.
- Quy tắc liên quan (`BR-nnn`) nếu có, và `BR` đó phải được định nghĩa ở mục 4.

**5. Câu hỏi mở không bị giấu.** Chưa biết thì ghi `- [ ] câu hỏi, người trả lời`. Tài liệu chỉ được chuyển sang `approved` khi mọi dòng đã thành `- [x]` kèm đáp án.

**6. Trạng thái và người đổi.** `draft` (đang viết) → `review` (chờ PM đọc) → `approved` (PM duyệt) → `superseded` (bị thay). Agent được đặt `draft` và `review`; chỉ PM đặt `approved`.

**7. Một nguồn sự thật.** Tài liệu trong vault là bản gốc; bản trên Backlog là bản sao. Đổi ở vault trước, đồng bộ sau (skill `util-doc-backlog-document-sync`, mỗi lần ghi lên Backlog cần `APPROVE: backlog`).

## How to apply

1. `mg pm direction list <dự án>`; thiếu thì hỏi PM nguồn rồi `mg pm direction add`.
2. `mg pm doc new <dự án> <slug> --title "..." --owner "..."` (tạo `projects/<dự án>/docs/<slug>.md`).
3. Điền từng mục; thay hết `<...>`.
4. `mg pm doc verify projects/<dự án>/docs/<slug>.md` cho tới khi PASS. Cảnh báo `unknown-ticket` nghĩa là mã ticket chưa có trong vault: kiểm lỗi gõ hoặc chạy `mg pm refresh`.
5. Đưa PM duyệt; sau đó mới đồng bộ lên Backlog.

Các luật mà `mg pm doc verify` ép: đủ 8 mục; frontmatter đủ khoá (`id, type, project, status, owner, last_reviewed, directions, tickets`); mỗi `REQ` có tiêu chí và truy vết; mã `D-nnn` phải có trong sổ định hướng; mã `BR-nnn` phải được định nghĩa; mọi `REQ` có trong bảng truy vết; không còn `<...>`, `TODO`, `TBD`; `approved` không còn câu hỏi mở; có ít nhất một dòng lịch sử.

## Sources

- Mã nguồn: `scripts/pm/docs.mjs`, mẫu `scripts/pm/templates/business-doc.md`, lệnh `mg pm doc`, `mg pm direction`.
- Plan: `plans/261219-pm-preset/plan.md` (quyết định 6).
- Liên quan: `.agents/skills/util-doc-backlog-document-sync/SKILL.md`, `.agents/skills/pm-business-doc/SKILL.md`.
