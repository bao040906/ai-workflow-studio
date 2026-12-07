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

Luồng upsert giữ lựa chọn, trạng thái, job và đường dẫn đầu ra khi sản phẩm vẫn cùng `productKey`; SKU thiếu/trùng không được bật chọn. Nếu lần ghi bị ngắt trước khi commit, dữ liệu vận hành hiện tại vẫn được giữ. Khi đổi mã Apps Script sau này, vào **Deploy → Manage deployments → Edit → New version → Deploy** để cập nhật deployment hiện tại.

## Xử lý lỗi thường gặp

- `CATALOG_SHEET_NOT_CONFIGURED`: thiếu `GOOGLE_SHEETS_WEBAPP_URL` hoặc `GOOGLE_SHEETS_SYNC_TOKEN` trong `.env`; lưu lại và khởi động lại bridge.
- `CATALOG_SHEET_TOKEN_INVALID`: `A1_SYNC_TOKEN` và `GOOGLE_SHEETS_SYNC_TOKEN` không giống nhau.
- `CATALOG_SHEET_ID_NOT_CONFIGURED`: thiếu `A1_SHEET_ID` trong Script Properties.
- `CATALOG_SHEET_TAB_NOT_FOUND`: `A1_SHEET_NAME` phải đúng chính tả `Sheet vận hành`.
- `CATALOG_SHEET_HEADERS_MISMATCH`: hàng 4 từ A đến V khác tiêu đề schema của dự án.
- HTML đăng nhập hoặc lỗi quyền thay vì JSON: kiểm tra deployment là Web app, chạy dưới tài khoản của bạn, quyền truy cập cho phép bridge không đăng nhập Google, và URL `.env` là `/exec`.

