# AI Workflow Studio

> **AI Workflow Studio** là tiện ích mở rộng Chrome (Manifest V3) chuyên nghiệp phục vụ tạo ảnh & video AI hàng loạt, phòng dựng video Motion Studio, và tự động hóa quy trình trực quan (Visual Workflow Automation DAG).

---

## 🌟 Tính năng nổi bật

1. **Tạo nội dung đa nhà cung cấp (Gen Tab)**:
   - Hỗ trợ tạo ảnh và video theo prompt đơn hoặc theo lô (phân tách bằng dòng trống).
   - Nhập danh sách prompt từ file TXT, CSV, JSON với xem trước dữ liệu.
   - Quản lý tỉ lệ khung hình (16:9, 9:16, 1:1,...), độ phân giải, thời lượng, và số lượng.
   - Tự động lưu và khôi phục bản nháp.
2. **Hàng đợi bền vững (Resilient Queue Engine)**:
   - State machine hoàn chỉnh: `draft`, `validating`, `queued`, `preparing`, `submitting`, `running`, `paused`, `needs_user_action`, `needs_reconciliation`, `completed`, `partial`, `failed`, `cancelled`.
   - Giới hạn concurrency theo từng provider, điều tiết khoảng cách gửi (pacing delay).
   - Cơ chế tự phục hồi (Reconciliation) sau khi Service Worker bị ngắt hoặc trình duyệt khởi động lại.
   - Thử lại có kiểm soát (Backoff retry), chống submit trùng lặp.
3. **Trình biên tập quy trình trực quan (Visual Workflow Editor Canvas)**:
   - Bảng vẽ kéo thả node xây dựng trên React Flow với đầy đủ pan, zoom, fit view, auto layout.
   - Hỗ trợ 18 khối chức năng (Node Types) đa dạng.
   - Đồ thị phụ thuộc (DAG): kiểm tra vòng lặp (cycle detection), sắp xếp topo, type-safety theo cổng dữ liệu.
   - Đặt slug và tham chiếu chéo bằng cú pháp `@slug` trong prompt.
   - Xuất/nhập JSON có phiên bản, lưu thành mẫu (Template).
4. **Motion Studio**:
   - Dựng video nguồn thành các phân đoạn (segments) theo thời lượng hoặc mốc thời gian.
   - Trích xuất frame (đầu, cuối, thời điểm tùy chọn) làm ảnh tham chiếu.
   - Chế độ so sánh video nguồn và kết quả Dual Video Player cạnh nhau.
   - Tùy chọn giữ hoặc tắt âm thanh gốc, xuất video cuối.
5. **Thư viện Prompts & Media**:
   - Thư viện prompt hỗ trợ biến động dạng `{{variable}}`, tự sinh form điền biến.
   - Media Library lưu trữ cục bộ trong IndexedDB, ghi provenance nguồn gốc (provider, prompt, date).
6. **Công cụ sáng tạo (Creative Tools)**:
   - **Angles**: Tạo ảnh từ 12+ góc máy cinematic.
   - **Effects**: Áp dụng 15+ preset phong cách thẩm mỹ với thanh điều chỉnh cường độ.
   - **Video Split**: Cắt video thành các đoạn nhỏ.
   - **Watermark Helper**: Cắt/inpaint watermark an toàn trên canvas cục bộ.
7. **Giao thức MCP Bridge (Model Context Protocol)**:
   - Máy chủ bridge cục bộ kết nối Antigravity, Claude Desktop, Codex qua stdio và HTTP JSON-RPC 2.0.
   - Thao tác: `get_status`, `submit_generation`, `get_queue_jobs`, `run_workflow`.

---

## 🚀 Hướng dẫn cài đặt vào Chrome

### Bước 1: Chuẩn bị bản build
Bản build đã được tạo sẵn trong thư mục `dist/` và file nén `ai-workflow-studio-v1.0.0.zip`.

Nếu muốn tự build từ mã nguồn:
```bash
# 1. Cài đặt dependencies
npm install

# 2. Chạy test xác nhận
npm test

# 3. Build extension
npm run build
```

### Bước 2: Nạp vào trình duyệt (Load unpacked)
1. Mở trình duyệt Chrome, Cốc Cốc, Brave hoặc Edge.
2. Truy cập thanh địa chỉ: `chrome://extensions/` (hoặc `coccoc://extensions/`).
3. Bật công tắc **Chế độ dành cho nhà phát triển** (**Developer mode**) ở góc trên bên phải.
4. Bấm nút **Tải tiện ích đã giải nén** (**Load unpacked**).
5. Chọn thư mục `dist` trong dự án: `c:\Users\Admin\extension\dist`.
6. Biểu tượng **AI Workflow Studio** sẽ xuất hiện trên thanh công cụ trình duyệt.
7. Bấm vào icon để mở Side Panel hoặc ghim lên thanh công cụ.

---

## 📂 Cấu trúc thư mục mã nguồn

```
extension/
├── dist/                    # Bản build hoàn chỉnh để Load unpacked
├── mcp-server/              # Máy chủ Model Context Protocol (bridge.mjs)
├── public/                  # Static assets & manifest.json
│   ├── icons/               # Biểu tượng trung tính 16, 32, 48, 128px
│   └── manifest.json        # Chrome Extension Manifest V3
├── src/
│   ├── background/          # Service Worker & Alarms Watchdog
│   ├── content/             # Content script cho các tab web
│   ├── domain/              # Domain models, states, capabilities
│   ├── pages/
│   │   ├── workflow/        # Visual Workflow Editor (React Flow)
│   │   ├── studio/          # Motion Studio Timeline & Frame Extractor
│   │   └── settings/        # Cấu hình hệ thống & API
│   ├── providers/           # Adapter: Flow, ChatGPT, Grok, Gemini, Muse, Demo
│   ├── queue/               # Queue Engine, State Machine, Persistence
│   ├── shared/              # Branding, config, i18n (VI/EN), CSS
│   ├── sidepanel/           # Side Panel giao diện chính và các Tab
│   ├── storage/             # Dexie IndexedDB & Chrome Storage
│   ├── studio/              # Studio Engine & video processor
│   └── workflows/           # 18 Node Types, DAG Engine, Topological Executor
├── tests/                   # Vitest unit & integration test suite
├── ai-workflow-studio-v1.0.0.zip # File nén zip bản build
├── ARCHITECTURE.md          # Tài liệu kiến trúc hệ thống
├── FEATURE_PARITY.md        # Bảng đối chiếu tính năng với TobyFlow
├── PROVIDER_SUPPORT.md      # Hướng dẫn chi tiết các provider
├── WORKFLOW_NODE_REFERENCE.md # Hướng dẫn chi tiết 18 loại node
├── TEST_REPORT.md           # Báo cáo kiểm thử tự động
└── CUSTOMIZATION_GUIDE.md   # Hướng dẫn cá nhân hóa thương hiệu & mẫu
```

---

## 🛠️ Sử dụng MCP Bridge với Antigravity / Claude Desktop

Máy chủ MCP bridge nằm trong thư mục `mcp-server/bridge.mjs`.

Thêm vào cấu hình MCP client (`claude_desktop_config.json` hoặc Antigravity):
```json
{
  "mcpServers": {
    "ai-workflow-studio": {
      "command": "node",
      "args": ["c:/Users/Admin/extension/mcp-server/bridge.mjs"]
    }
  }
}
```
Các AI Agent giờ đây có thể trực tiếp kiểm tra hàng đợi, tạo ảnh/video và kích hoạt workflow tự động.
