// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, threshold T146); living-docs-exempt — English texts of agent-write
export default {
  "Trợ lý vừa bật bộ chức năng {ids} lúc {when}.": "The assistant just turned on the preset {ids} at {when}.",
  "Trợ lý vừa tắt bộ chức năng {ids} lúc {when}.": "The assistant just turned off the preset {ids} at {when}.",
  "Trợ lý vừa hoàn tác thay đổi bộ chức năng gần nhất lúc {when}.": "The assistant just undid the latest preset change at {when}.",
  "Trợ lý vừa đổi dữ liệu lúc {when}.": "The assistant just changed data at {when}.",
  "Trợ lý vừa gỡ mã {scope} khỏi dự án {project} lúc {when}.": "The assistant just took the code {scope} out of the project {project} at {when}.",
  "Trợ lý vừa đặt mã {scope} vào dự án {project} lúc {when}.": "The assistant just put the code {scope} under the project {project} at {when}.",
  "Trợ lý vừa thêm chức năng {id} của bạn lúc {when}.": "The assistant just added your feature {id} at {when}.",
  "Trợ lý vừa đo kỹ năng {id} lúc {when}.": "The assistant just measured the skill {id} at {when}.",
  "Trợ lý vừa ghi một dòng tiến độ vào {id} lúc {when}.": "The assistant just added a progress line to {id} at {when}.",
  "Công tắc này chỉ chặn trợ lý chỉ có MCP. Trợ lý có dòng lệnh (shell) vẫn chạy được mg … --apply, như trước nay.": "This switch only blocks assistants that have MCP alone. An assistant with a command line (shell) can still run mg … --apply, as before.",
  "Đang bật": "On",
  "Tắt": "Turn off",
  "Đang tắt": "Off",
  "Bật": "Turn on",
  "Trợ lý chỉ có MCP được áp dụng thay đổi (gia hạn ghi chú cũ, bật hoặc tắt bộ chức năng, nhập thư mục đã cho phép, gán mã vào dự án, thêm chức năng của bạn, đo kỹ năng). Hai việc đầu có nút hoàn tác; các việc còn lại chỉ thêm hoặc đổi một mục, muốn quay lại thì làm tay.": "Assistants with MCP alone can apply changes (renew old notes, turn presets on or off, import an allowed folder, put a code under a project, add a feature of your own, measure a skill). The first two can be undone with a button; the others only add or change one item, so going back is done by hand.",
  "Trợ lý chỉ có MCP chỉ xem trước được: công cụ nói \"sẽ đổi gì\" nhưng không đổi gì.": "Assistants with MCP alone can only preview: the tool says \"what would change\" but changes nothing.",
} as Record<string, string>;
