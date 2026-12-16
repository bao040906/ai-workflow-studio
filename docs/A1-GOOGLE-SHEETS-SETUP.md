# A1-03: cấu hình ghi catalog vào Google Sheet

A1-03 dùng Google Apps Script làm cổng ghi. Extension gửi từng lô catalog tới MCP bridge trên máy bạn; bridge chuyển yêu cầu tới Apps Script. Script kiểm tra token, giữ lô tạm trong tab ẩn rồi mới cập nhật `Sheet vận hành`. Ani (A1-02) và Dragon (A1-01) dùng chung luồng này.

**Chưa có lượt ghi live cho đến khi bạn deploy Apps Script, thêm URL/token vào bridge và chạy đồng bộ thử.** Không gửi token qua chat, email, GitHub hoặc nhập vào extension. Trong extension chỉ cần khóa MCP bridge cục bộ (`ANINAIL_BRIDGE_TOKEN`).

## 1. Tạo Apps Script

1. Đăng nhập đúng Google account có quyền chỉnh sửa Sheet, rồi mở [script.google.com/home/start](https://script.google.com/home/start) và chọn **Dự án mới**.
2. Đặt tên dự án, ví dụ `AI Workflow Studio – A1 Sheet Writer`.
3. Mở tệp `Code.gs`, xóa mã mẫu và dán toàn bộ mã trong [`mcp-server/google-sheets-catalog.gs`](https://github.com/bao040906/ai-workflow-studio/blob/main/mcp-server/google-sheets-catalog.gs). Bấm **Lưu**.

## 2. Thêm Script Properties

Trong Apps Script, bấm bánh răng **Project Settings / Cài đặt dự án** → **Script Properties / Thuộc tính tập lệnh** → **Add script property / Thêm thuộc tính tập lệnh**. Tạo đúng ba thuộc tính:

| Property | Value |
| --- | --- |
| `A1_SHEET_ID` | `19N_UKF95OrhjtPlW0b3lr0lvCQgsp8OvL3aEgV1wHeY` |
| `A1_SHEET_NAME` | `Sheet vận hành` |
| `A1_SYNC_TOKEN` | Một khóa bí mật ngẫu nhiên tối thiểu 32 ký tự; tự tạo theo lệnh bên dưới |

Để tạo khóa ngẫu nhiên ngay trên Windows PowerShell, chạy lệnh này tại máy bạn rồi lưu đầu ra vào chỗ an toàn:

```powershell
$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
```

Giữ nguyên khóa này để dùng lại ở bước 5. Không chụp màn hình hoặc gửi khóa cho người khác.

## 3. Cấp quyền Google Sheet cho script

1. Quay lại trình soạn thảo Apps Script.
2. Trên thanh công cụ, mở danh sách hàm, chọn `authorizeA1SheetsAccess`, rồi bấm **Run / Chạy**.
3. Khi Google hỏi quyền, chọn đúng tài khoản sở hữu/quản lý Sheet và bấm **Allow / Cho phép**. Nếu hiện cảnh báo ứng dụng chưa được Google xác minh, chỉ tiếp tục nếu đây là dự án Apps Script bạn vừa tạo và đã dán mã từ repository của mình.
4. Mở **Execution log / Nhật ký thực thi**. Nếu thành công, log sẽ báo quyền Sheet và hàng tiêu đề A:V đã sẵn sàng. Nếu báo `CATALOG_SHEET_HEADERS_MISMATCH`, kiểm tra tiêu đề ở hàng 4 của tab `Sheet vận hành`; không sửa tiêu đề tùy ý.

## 4. Deploy thành Web App

1. Bấm **Deploy / Triển khai** → **New deployment / Lần triển khai mới**.
2. Bấm biểu tượng bánh răng cạnh **Select type / Chọn loại** → **Web app / Ứng dụng web**.
3. Đặt mô tả, ví dụ `A1-03 Sheet writer`.
4. **Execute as / Thực thi dưới tư cách:** chọn **Me / Tôi**. Như vậy Apps Script dùng quyền Sheet của tài khoản bạn.
5. **Who has access / Ai có quyền truy cập:** chọn **Anyone / Bất kỳ ai** nếu có. Bridge chạy trên máy bạn và không đăng nhập Google khi gửi POST; lựa chọn chỉ dành cho người đã đăng nhập Google sẽ không hoạt động với bridge này. Endpoint được bảo vệ bằng `A1_SYNC_TOKEN`, vì vậy khóa này phải được giữ bí mật. Nếu tài khoản Workspace không cho chọn truy cập ẩn danh, dừng ở đây và báo mình; quản trị viên Workspace cần cho phép hoặc cần đổi sang phương án xác thực OAuth.
6. Bấm **Deploy / Triển khai**, hoàn tất hộp thoại xin quyền nếu Google hiện lên.
7. Sao chép **Web app URL** kết thúc bằng `/exec`. Dùng URL triển khai thật `/exec`, không dùng URL thử nghiệm `/dev`.

## 5. Cấu hình MCP bridge trên máy bạn

Mở tệp `C:\Users\Admin\extension\mcp-server\.env` bằng Notepad. Thêm hai dòng dưới đây, thay URL và khóa mẫu bằng giá trị thật:

```ini
GOOGLE_SHEETS_WEBAPP_URL=https://script.google.com/macros/s/DEPLOYMENT_ID/exec
GOOGLE_SHEETS_SYNC_TOKEN=PASTE_THE_SAME_RANDOM_SECRET_HERE
```

`GOOGLE_SHEETS_SYNC_TOKEN` phải giống hệt `A1_SYNC_TOKEN` trong Script Properties. Không xóa các dòng `.env` hiện có như `ANINAIL_BRIDGE_TOKEN` hay cấu hình Shopify/Dragon. Lưu tệp rồi khởi động lại cửa sổ bridge bằng `npm.cmd start` tại `C:\Users\Admin\extension\mcp-server`.

## 6. Kiểm tra và ghi thử

1. Mở extension **AI Workflow Studio → Settings → Agent 1 · A1-02 Ani Nail catalog**.
2. Nhập khóa MCP bridge cục bộ (giá trị `ANINAIL_BRIDGE_TOKEN` của máy), sau đó bấm **Kiểm tra Google Sheet**.
3. Kết quả thành công phải xác nhận spreadsheet và tab `Sheet vận hành`. Lệnh kiểm tra cũng xác minh hàng tiêu đề A:V.
4. Bấm **Ghi catalog Ani vào Sheet** để ghi Ani. Để ghi Dragon, đồng bộ/import Dragon trước rồi bấm **Ghi Dragon vào Sheet** trong mục A1-01.
5. Xác nhận ở tab `Sheet vận hành`: catalog được ghi từ hàng 5; script thêm các cột W:Y cho ID ổn định, tình trạng SKU và cờ có trong lần đồng bộ mới nhất. Tab `__A1_Catalog_Staging` được tạo ẩn để lưu các lô đang chạy.

## 7. Chạy A1-04 với các sản phẩm đã chọn

Sau khi cập nhật `mcp-server/google-sheets-catalog.gs`, dán toàn bộ phiên bản mới vào Apps Script và triển khai **New version** của Web App. Khởi động lại bridge để nạp các route `/catalog/sheet/selected`, `/ack` và `/fail`.

1. Trong `Sheet vận hành`, tick cột **Chọn** cho tối đa 25 dòng đang ở trạng thái `READY` hoặc `IMAGE_UPDATE_REQUIRED`; chỉ dòng có SKU duy nhất và ảnh HTTPS trong snapshot mới nhất mới được gửi.
2. Mở AI Workflow Studio → Settings → Agent 1 · A1-04. Chọn Flow hoặc Muse, kiểm tra prompt version/template rồi bấm **Chạy các dòng được chọn**.
3. Extension tải từng ảnh, giới hạn 10 MiB, kiểm tra PNG/JPEG/WebP và lưu vào media store trước khi tạo đúng một job video cho SKU. Background ghi ledger job bền vững trong IndexedDB và dùng Job ID của Sheet làm ID hàng đợi; retry cùng job không tạo bản sao. Prompt template hỗ trợ `{{sku}}`, `{{product_name}}`, `{{product_url}}`.
4. Sau khi hàng đợi xác nhận job, Sheet được cập nhật thành `QUEUED` và bỏ dấu chọn. Nếu phản hồi bị mất, dòng vẫn `SELECTED` với cùng Batch ID, Job ID và Idempotency key để chạy lại an toàn. Ảnh lỗi được chuyển thành `IMAGE_UPDATE_REQUIRED`; cập nhật URL ảnh rồi tick lại. Lượt mới cấp ID job mới vì lần trước chưa được gửi vào hàng đợi.

A1-04 kết thúc ở bước hàng đợi nhận job; theo dõi ảnh/video và lỗi tạo trong tab **Tasks/History** của extension. Cột duyệt và URL video nháp trên Sheet hiện dành cho bước đồng bộ kết quả sau, không được đánh dấu hoàn tất chỉ vì job đã được xếp hàng.

Mỗi lượt lấy tối đa 25 dòng để không vượt giới hạn bridge. Nếu còn các dòng được tick, bấm chạy lại để lấy lô tiếp theo.

Nút **Ghi catalog** chỉ dùng snapshot đã lưu trong IndexedDB; nó không gọi Shopify để đọc catalog lần nữa. Cùng một snapshot có ID xác định, nên bấm ghi lại sau khi đã thành công sẽ được Apps Script bỏ qua. Bấm **Đồng bộ catalog Ani** chỉ khi muốn đọc thay đổi mới từ Shopify. Khi ghi, extension gom biến thể theo URL sản phẩm và chỉ chọn một biến thể đại diện có SKU/ảnh hợp lệ; Apps Script cũng tự gom trùng trước khi commit. Các dòng biến thể cũ chưa được chọn và chưa có job/video sẽ được xóa nội dung sau khi dòng sản phẩm đại diện đã ghi thành công; dòng có trạng thái xử lý được giữ lại.

Luồng upsert giữ lựa chọn, trạng thái, job và đường dẫn đầu ra khi sản phẩm vẫn cùng SKU đại diện (`productKey`); SKU thiếu/trùng không được bật chọn. Nếu lần ghi bị ngắt trước khi commit, dữ liệu vận hành hiện tại vẫn được giữ. Sau khi cập nhật mã Apps Script, vào **Deploy → Manage deployments → Edit → New version → Deploy** để bật bước gom trùng và dọn các dòng biến thể cũ chưa xử lý.

## Xử lý lỗi thường gặp

- `CATALOG_SHEET_NOT_CONFIGURED`: thiếu `GOOGLE_SHEETS_WEBAPP_URL` hoặc `GOOGLE_SHEETS_SYNC_TOKEN` trong `.env`; lưu lại và khởi động lại bridge.
- `CATALOG_SHEET_TOKEN_INVALID`: `A1_SYNC_TOKEN` và `GOOGLE_SHEETS_SYNC_TOKEN` không giống nhau.
- `CATALOG_SHEET_ID_NOT_CONFIGURED`: thiếu `A1_SHEET_ID` trong Script Properties.
- `CATALOG_SHEET_TAB_NOT_FOUND`: `A1_SHEET_NAME` phải đúng chính tả `Sheet vận hành`.
- `CATALOG_SHEET_HEADERS_MISMATCH`: hàng 4 từ A đến V khác tiêu đề schema của dự án.
- `CATALOG_SHEET_BUSY`: Apps Script đang hoàn tất một lần ghi khác; yêu cầu sẽ chờ tối đa 60 giây. Nếu lần ghi vẫn bận, thử lại bằng cùng snapshot để tiếp tục staging an toàn.
- `CATALOG_SHEET_FAILED`: extension giờ hiển thị chi tiết ngắn và mã lần chạy. Trong Apps Script → **Thực thi**, mở lần `doPost` tương ứng và tìm dòng log `A1_CATALOG_SHEET_ERROR` theo mã đó; log không chứa token hoặc nội dung catalog.
- HTML đăng nhập hoặc lỗi quyền thay vì JSON: kiểm tra deployment là Web app, chạy dưới tài khoản của bạn, quyền truy cập cho phép bridge không đăng nhập Google, và URL `.env` là `/exec`.

