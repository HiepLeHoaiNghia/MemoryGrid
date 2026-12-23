<!-- living-docs-exempt — Vietnamese README of the exported engine repository, not a docs/features doc -->
<p align="left">
  <img src="../../docs/assets/logo.png" width="68" height="68" alt="Logo MemoryGrid: nửa bộ não nối với các đường mạch" />
</p>

# MemoryGrid

[![MIT licence](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Node 22.16 trở lên](https://img.shields.io/badge/node-%3E%3D22.16-3fb950.svg)](#cài-đặt-dưới-1-phút)
[![Test](https://github.com/HiepLeHoaiNghia/MemoryGrid/actions/workflows/test.yml/badge.svg)](https://github.com/HiepLeHoaiNghia/MemoryGrid/actions/workflows/test.yml)

> **Bộ nhớ cho agent lập trình bằng AI: một thư mục tệp markdown nằm trên máy của bạn.**
> Agent tìm và ghi ghi chú của bạn qua [MCP](https://modelcontextprotocol.io); khi một sự thật đổi, giá trị cũ vẫn được giữ cùng ngày kết thúc; không có gì được ghi nếu bạn hoặc agent không yêu cầu. Không tài khoản, không đám mây, không phải chạy server nào để bắt đầu.

<p>
  <sub>
    <a href="../../README.md">English</a> &nbsp;·&nbsp;
    <strong>Tiếng Việt</strong> (các màn hình đầu, cài đặt, đo kiểm và giới hạn; tài liệu đầy đủ bằng tiếng Anh, ở <a href="../../README.md">README.md</a>)
  </sub>
</p>

Chạy được với **Claude Code** và **omp** (lệnh `mg memory connect` đã được đối chiếu với tài liệu của chính từng host). Với Codex, Cursor, Cline, VS Code và Gemini CLI, lệnh chỉ in ra dạng `mcpServers` thông dụng và dạng này **chưa được kiểm tra** với các host đó; host nào chạy được một lệnh stdio cũng dùng được.

![Demo trong terminal: một lần tìm trong ghi chú runbook thấy runbook sao lưu đầu tiên, rồi một sự thật đổi từ MySQL sang PostgreSQL và được hỏi theo tháng 3 và tháng 9](../../docs/assets/demo.gif)

<sub>Đầu ra thật của `mg memory search "what to do when the nightly dump fails"` (hiện 3 trong 7 kết quả) và `mg memory kg add`, `mg memory kg query --as-of=…`; phần gõ phím được phát lại. Một kho giả định gồm 8 ghi chú của một nhóm nhỏ (runbook, quyết định, nhật ký), bằng tiếng Anh, chỉ tìm theo từ khóa (không dùng Ollama).</sub>

> **Vì sao tôi làm ra nó:** các công cụ bộ nhớ tôi từng thử ghi những thứ tôi không yêu cầu, và khi một sự thật đổi thì bản cũ vẫn nằm cạnh bản mới. Một người đã kiểm toán một công cụ bộ nhớ khác và thấy [97,8% trong 10.134 mục đã lưu là rác](https://github.com/mem0ai/mem0/issues/4573) (một người, một công cụ; tôi không suy ra cho mọi công cụ). Vì vậy công cụ này chỉ ghi khi được yêu cầu, giữ lịch sử của một sự thật, và có thể thu hồi những gì đã lưu tiện tay. Tôi là người làm ra nó và tôi đã đo nó với Basic Memory; phần [đo kiểm](#đo-kiểm) nói rõ chỗ hòa và chỗ thua.

| Không có MemoryGrid | Có MemoryGrid |
| --- | --- |
| Agent lưu ghi chú bạn không hề yêu cầu | Chỉ ghi khi agent hoặc bạn gọi một công cụ ghi (`memory_capture`, `knowledge_create`), chỉ vào bốn thư mục, sau khi quét bí mật |
| Một sự thật đổi và giá trị cũ nằm cạnh giá trị mới | `memory_kg_add` kết thúc giá trị cũ vào ngày trước khi giá trị mới bắt đầu; `memory_kg_query` với `as_of` trả lời "ngày đó điều gì đúng" (10 trên 10 kịch bản thử đúng) |
| Ghi chú lưu tiện tay chất đống | Có thể lưu trữ sau 90 ngày vào `.mg-archive/` và khôi phục đúng từng byte (`mg memory prune`, `mg memory archive restore`); trong một mô phỏng, số ghi chú còn dùng giảm từ 394 xuống 128 |
| Tìm kiếm trượt khi câu hỏi không lặp lại từ của trang | Từ khóa cộng vector chạy cục bộ (`bge-m3` qua Ollama): MRR 0.713 trên câu hỏi diễn đạt lại, so với 0.611 của BM25 thường |
| Ghi chú của bạn nằm trong cơ sở dữ liệu của người khác | Tệp `.md` thường trong thư mục của bạn; chỉ mục được sinh ra từ chúng và xóa đi lúc nào cũng được |
| Bạn không biết tìm kiếm có thấy ghi chú của mình không | `scripts/memory-eval` báo hit@k và MRR kèm khoảng tin cậy 95% cho chính câu hỏi của bạn |

## Cài đặt dưới 1 phút

Cần **Node.js 22.16 trở lên** trên macOS hoặc Linux (Windows chưa được thử). Gói duy nhất được cài là `yaml`.

```bash
npm install -g memorygrid
memorygrid setup            # cho xem nó sẽ làm gì
memorygrid setup --apply    # tạo ~/memorygrid-notes, nối server bộ nhớ vào Claude Code, thêm ba hook và gắn các skill, cho các agent có lệnh nằm trong PATH
```

Thêm vào dòng đó thứ bạn cần:

| Tùy chọn | Thêm gì |
| --- | --- |
| `--agent-write` | cho agent ghi ghi chú và dòng tiến độ (không có thì agent chỉ xem trước) |
| `--preset project-manager` | cho người quản lý dự án: skill và công cụ xem tình hình dự án, đợt release, tài liệu nghiệp vụ đọc từ code hoặc viết theo chuẩn |
| `--light` | cho máy yếu hoặc quota nhỏ: danh sách công cụ ngắn, không ghi nhật ký dùng skill |

Đo trong một container `node:22.16.0-slim` sạch (không git, không pnpm): cài mất 1,17 giây và lần tìm đầu tiên 0,07 giây. Muốn sửa mã thì clone repo này rồi chạy `pnpm install --frozen-lockfile` và `pnpm run install:mg`. Các bước chi tiết cho từng host nằm trong [README tiếng Anh](../../README.md#install-in-detail).

## Đo kiểm

Đo trên một chiếc MacBook ngày 2026-12-12. Tập tài liệu là 189 trang "concepts" của tài liệu Kubernetes (CC BY 4.0); 118 câu hỏi, mỗi câu hỏi hai lần (nguyên văn và diễn đạt lại), và 72 câu mà các trang không trả lời được. Các câu hỏi do tác giả của MemoryGrid (một agent AI) viết và **không ai kiểm tra từng câu**; một script và hai mô hình đã kiểm tra, kèm các mẫu đối chứng. Mọi hệ thống chạy qua MCP trên stdio với cài đặt mặc định. MRR là trung bình của 1 chia cho thứ hạng của trang đúng (1.000 là hoàn hảo). Tôi cũng làm ra công cụ tôi đem ra so sánh, nên hãy đọc phần "chưa được thử công bằng" trong báo cáo đo.

| Hệ thống | MRR nguyên văn | MRR diễn đạt lại | Thời gian lập chỉ mục |
| --- | --- | --- | --- |
| BM25 trên cùng các tệp (không qua MCP) | 0.823 | 0.611 | 0,1 giây |
| MemoryGrid, tìm theo từ khóa | 0.823 | 0.614 | dưới 0,1 giây |
| MemoryGrid, với `bge-m3` (kết hợp) | 0.833 | 0.713 | 10 giây |
| Basic Memory 1.1.0, text | 0.489 | 0.345 | 252 giây |
| Basic Memory 1.1.0, hybrid | 0.626 | 0.465 | 278 giây |
| Basic Memory 1.1.0, semantic | 0.828 | 0.662 | 296 giây |
| Server bộ nhớ tham chiếu của MCP | 0.000 | 0.000 | 0,1 giây |

- MemoryGrid với `bge-m3` và chế độ semantic của Basic Memory không phân biệt được trong tiếng Anh: chênh lệch (+0.005 và +0.051) nằm trong khoảng tin cậy 95% quanh 0. Chế độ text và hybrid của Basic Memory kém xa chế độ semantic trên các câu hỏi này.
- Vector giúp nhiều nhất khi câu hỏi không lặp lại từ của trang: trên câu hỏi diễn đạt lại, bản kết hợp của MemoryGrid cao hơn khoảng 0.10 so với chế độ từ khóa của chính nó và so với BM25 thường.
- Tìm theo từ khóa của MemoryGrid bằng BM25 thường trên các câu hỏi này. Nó không tốt hơn.
- Server tham chiếu là một đồ thị tri thức do agent tự điền; nó khớp cả câu hỏi như một chuỗi con nên không tìm được gì. Nó không được làm ra cho việc này.
- Mọi hệ thống có tìm kiếm đều trả về các ghi chú gần nhất cho câu hỏi không có đáp án. MemoryGrid ghi cho mỗi kết quả biết nó tìm được bao nhiêu từ của bạn (`coverage`).

Với tiếng Việt, trên 275 ghi chú ngắn tự dựng (40 câu hỏi, mỗi câu hỏi hai cách):

| Hệ thống | MRR nguyên văn | MRR diễn đạt lại |
| --- | --- | --- |
| BM25 trên cùng các tệp (không qua MCP) | 0.884 | 0.855 |
| MemoryGrid, tìm theo từ khóa | 0.905 | 0.858 |
| MemoryGrid, với `bge-m3` (kết hợp) | 0.975 | 0.956 |
| Basic Memory 1.1.0, text | 0.282 | 0.346 |
| Basic Memory 1.1.0, hybrid | 0.403 | 0.447 |
| Basic Memory 1.1.0, semantic | 0.847 | 0.784 |

MemoryGrid với `bge-m3` đạt điểm cao hơn chế độ semantic của Basic Memory ở đây (hơn 0.128 và 0.172, khoảng tin cậy nằm trên 0); trong tiếng Anh, trên cùng các ghi chú đó, hai bên hòa. Với 40 câu hỏi và ghi chú tự dựng gọn gàng, hãy coi đây là gợi ý chứ không phải bảng xếp hạng.

Phương pháp, từng con số kèm khoảng tin cậy, lệnh để chạy lại và mọi thứ chưa được thử công bằng: [`scripts/memory-eval/benchmark/README.md`](../../scripts/memory-eval/benchmark/README.md).

## Giới hạn

- **Tìm kiếm.** Phép đo chỉ có một tập tài liệu tiếng Anh, chạy trên một máy. MemoryGrid và Basic Memory dùng mô hình embedding khác nhau trên phần cứng khác nhau; một mô hình lớn hơn hay nhỏ hơn ở bên nào cũng có thể đổi thứ tự của hai bên.
- **Câu hỏi không có đáp án.** Tìm kiếm vẫn trả về các ghi chú gần nhất dù không ghi chú nào trả lời. Cắt kết quả theo `coverage` làm mất nhiều đáp án đúng hơn số kết quả sai loại được, nên MemoryGrid chỉ gắn nhãn.
- **Ứng dụng máy tính** còn là bản beta, chỉ cho macOS chip Apple, và **chưa ký, chưa công chứng**: macOS chặn lần mở đầu của bản tải về cho đến khi bạn mở bằng chuột phải, Open. Giao diện bằng tiếng Việt.
- **Windows** chưa được thử, nên chưa hỗ trợ. **Linux** được kiểm bằng quy trình test (xem README tiếng Anh), không phải bằng việc dùng hằng ngày của tác giả.
- **Bí mật.** Cổng ghi từ chối các dạng token đã biết và các mẫu thông tin xác thực thường gặp. Đó là một tập mẫu, không phải lời hứa rằng mọi bí mật đều bị bắt.

## Bảo trì

**Bảo trì theo khả năng**: một người, thời gian rảnh. Đọc [CONTRIBUTING.md](../../CONTRIBUTING.md) trước khi viết mã, [SECURITY.md](../../SECURITY.md) để báo lỗ hổng một cách riêng tư, và [Quy tắc ứng xử](../../CODE_OF_CONDUCT.md). Giấy phép MIT, xem [LICENSE](../../LICENSE).
