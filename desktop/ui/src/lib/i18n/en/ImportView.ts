// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, threshold T146); living-docs-exempt — English texts of ImportView
export default {
  'Nhập ghi chú từ một thư mục': 'Import notes from a folder',
  'Chép các tệp .md và .txt của một thư mục (ví dụ bản xuất từ ứng dụng ghi chú khác) vào kho. Luôn xem trước trước khi chép. Không ghi đè tệp nào có sẵn, không đổi gì trong thư mục nguồn, tệp giống khóa bí mật bị loại. Tệp HTML, CSV và ảnh chưa được nhập.': 'Copy the .md and .txt files of a folder (for example an export from another notes app) into the vault. Always preview before copying. No existing file is overwritten, nothing is changed in the source folder, and files that look like secret keys are skipped. HTML, CSV and image files are not imported yet.',
  'Đường dẫn thư mục nguồn': 'Path of the source folder',
  'Chọn thư mục…': 'Choose folder…',
  'Thư mục đích trong kho (để trống: imported/<tên thư mục nguồn>)': 'Target folder in the vault (leave empty: imported/<source folder name>)',
  'Đang chạy…': 'Running…',
  'Xem trước': 'Preview',
  'Nhập': 'Import',
  '{n} tệp': '{n} files',
  'Đã chép': 'Copied',
  'Xem trước, chưa ghi gì': 'Preview, nothing written yet',
  '{n} tệp vào': '{n} files into',
  '{already} tệp đã có sẵn đúng nội dung đó, {skipped} tệp bị loại.': '{already} files already exist with that exact content, {skipped} files skipped.',
  '{path} đã có ({target})': '{path} already exists ({target})',
  '{path} bị loại: {reason}': '{path} skipped: {reason}',
} as Record<string, string>;
