# Cập nhật Agent 1/2 từ GitHub

Settings không còn catalog Ani/Dragon/Google Sheet. Khóa bridge vẫn ở mục Kết nối Agent.

## Người sử dụng

- Sau lần nạp bộ cập nhật đầu tiên, mở Settings → Cập nhật phiên bản.
- Thư mục nhận bản cập nhật phải đúng thư mục đã nạp ở chrome://extensions → Chi tiết.
  Bộ chuyển máy nhận tự động thư mục extension bên cạnh bridge; cài kiểu khác nhập đường dẫn một lần.
- Bấm Kiểm tra phiên bản mới → Cập nhật → Nạp lại extension. Sau đó tải lại Canvas.
- Chỉ cập nhật khi Agent/queue/workflow đã dừng hoặc hoàn tất. Agent 2 đang xuất hoặc Agent 1 đang chạy sẽ chặn cập nhật.
- Bridge tải file từ repo bao040906/ai-workflow-studio, kiểm tra SHA-256, sao lưu rồi ghi file.
  Không cần cài Git hay tải/giải nén ZIP cho các lần sau.
- `.env`, updater-config.json, shared-mcp-jobs.json, dữ liệu Chrome và batch không thuộc danh sách file cập nhật.
- Sao lưu nằm trong mcp-server/.aiws-updater hoặc bridge/.aiws-updater. Không xóa khi lần cập nhật cần sửa chữa.
- Bản thay đổi quyền manifest bị chặn để người dùng xem lại quyền bằng cách cập nhật thủ công.
- Canvas Web được triển khai riêng ở URL đang dùng; không lưu dữ liệu dự án trên GitHub.

## Lần đầu trên máy đã dùng ZIP cũ

Tải file CAP_NHAT_LAN_DAU.cmd của bản phát hành, đặt cùng cấp 01_CAU_HINH.cmd,
02_BAT_DAU.cmd và thư mục runtime/extension/bridge trong bộ đã giải nén. Dừng/hoàn tất Agents.
Chạy file, gõ CAP NHAT. File sẽ cài bộ cập nhật, giữ khóa/cấu hình cũ, khởi động lại đúng bridge
của bộ đó nếu có thể xác minh, rồi hướng dẫn nạp lại extension. Không tự tạo job Flow.
Nếu bridge được mở thủ công và không có bridge-process.json, dừng cửa sổ bridge cũ và chạy lại
02_BAT_DAU.cmd. Không gỡ rồi cài lại extension vì có thể mất dữ liệu Chrome.

## Phát hành bản sau

1. Sửa mã nguồn; tăng version trong package.json, package-lock.json, public/manifest.json,
   mcp-server/release-info.json và RUNNING_VERSION của mcp-server/updater.mjs.
2. Chạy build extension. Chạy kiểm tra phù hợp; updater có bài kiểm tra độc lập:
   `node tests/updater.node.mjs <THU_MUC_TEST_MOI>`.
3. `node scripts/prepare-github-update.mjs prepare` tạo payload nhẹ trong updates/releases/<version>.
4. Commit và push mã + payload lên main. Không đưa .env, Chrome storage, workflow cá nhân hoặc Node/FFmpeg binaries lên Git.
5. `node scripts/prepare-github-update.mjs channel <SHA_COMMIT_PAYLOAD>` rồi commit/push updates/stable.json.
   Kênh stable trỏ vào SHA cố định, nên file tải luôn khớp cùng một bản phát hành.
6. Không sửa payload của version đã phát hành; tăng version mới nếu cần sửa. Kiểm tra trên Settings.

Lệnh `channel` kiểm tra kích thước và SHA-256 của từng blob trong commit payload,
đồng thời đối chiếu phiên bản extension/bridge trước khi ghi stable.json.
Có thể kiểm tra lại bằng `node scripts/verify-github-update.mjs`.
Không dùng công cụ upload text có thể đổi CRLF/LF cho payload; giữ nguyên byte
theo `.gitattributes`. Sau khi công bố, tải thử toàn bộ file qua URL commit cố định.

### Phát hành lại 1.6.162

Bản 1.6.161 có 7 file bị đổi CRLF thành LF khi upload, làm sai kích thước/SHA-256.
Bản 1.6.162 đóng gói lại các asset extension của 1.6.161, giữ thay đổi chọn thư mục
và Canvas bridge, đồng bộ manifest, release-info và RUNNING_VERSION lên 1.6.162.
Các asset biên dịch được dùng lại vì đây là sửa gói phát hành. Payload mới được
tạo từ byte thực tế và kiểm tra ở commit trước khi chuyển kênh stable.

Bộ cài một lần được tạo với URL commit và SHA-256 cố định của updates/bootstrap.mjs.
Các khóa kiểm thử và config cục bộ không thuộc repo hoặc payload.
