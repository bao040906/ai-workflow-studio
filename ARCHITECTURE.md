# AI Workflow Studio — Kiến trúc hệ thống (ARCHITECTURE.md)

Tài liệu mô tả chi tiết thiết kế kỹ thuật, luồng dữ liệu, vòng đời hàng đợi và cơ chế chịu lỗi của **AI Workflow Studio**.

---

## 1. Tổng quan kiến trúc (High-Level Architecture)

```
+-----------------------------------------------------------------------------------------+
|                                CHROME EXTENSION (MV3)                                   |
|                                                                                         |
|  +---------------------+  +------------------------+  +-------------------------------+  |
|  |  Side Panel (UI)    |  | Workflow Editor (Page) |  |   Motion Studio (Page)        |  |
|  | - Gen & Batch Prompts| | - React Flow Canvas    |  | - Video Segmenter Timeline    |  |
|  | - Task Monitor      |  | - 18 Universal Nodes   |  | - Frame Capture (Canvas)      |  |
|  | - Prompts & Library |  | - Topological DAG Run  |  | - Dual Compare Video Player   |  |
|  +----------+----------+  +-----------+------------+  +---------------+---------------+  |
|             |                         |                               |                 |
|             +-------------------------+-------------------------------+                 |
|                                       |                                                 |
|                                       v                                                 |
|                        +------------------------------+                                 |
|                        |     Unified Queue Engine     |                                 |
|                        | - 13-state Finite Machine    |                                 |
|                        | - Concurrency & Rate Limiting|                                 |
|                        | - Checkpoint & Reconciliation|                                 |
|                        +--------------+---------------+                                 |
|                                       |                                                 |
|                     +-----------------+-----------------+                               |
|                     |                                   |                               |
|                     v                                   v                               |
|        +-------------------------+         +--------------------------+                 |
|        |    Provider Adapters    |         |     Storage Subsystem    |                 |
|        | - Flow (Web/Session)    |         | - IndexedDB (Dexie)      |                 |
|        | - ChatGPT (Tab / API)   |         |   (Media, Jobs, Journal) |                 |
|        | - Grok (Tab / API)      |         | - Chrome Storage Local   |                 |
|        | - Gemini (Tab / API)    |         |   (Settings, API Keys)   |                 |
|        | - Muse (Web Session)    |         +--------------------------+                 |
|        | - Demo (Offline Mock)   |                                                      |
|        +------------+------------+                                                      |
|                     |                                                                   |
+---------------------|-------------------------------------------------------------------+
                      |
                      v
      +---------------------------------+
      |        Local MCP Bridge         |
      |   - JSON-RPC 2.0 (Stdio / HTTP) |
      |   - Antigravity / Claude Desktop|
      +---------------------------------+
```

---

## 2. Finite State Machine (FSM) của Queue Engine

Hàng đợi sử dụng máy trạng thái hữu hạn với 13 trạng thái rõ ràng:

1. `draft`: Người dùng đang nhập prompt, chưa đưa vào hàng đợi.
2. `validating`: Kiểm tra tính hợp lệ của prompt, tham chiếu media, quota.
3. `queued`: Tác vụ nằm trong hàng đợi chờ phân bổ slot thực thi.
4. `preparing`: Chuẩn bị tài nguyên (nạp ảnh, trích xuất frame).
5. `submitting`: Đang gửi yêu cầu tới Provider Adapter.
6. `running`: Provider đã nhận tác vụ và đang trong quá trình sinh ảnh/video.
7. `paused`: Tạm dừng bởi người dùng (ở cấp batch hoặc task).
8. `needs_user_action`: Cần người dùng can thiệp (chưa đăng nhập, cần mở tab, CAPTCHA).
9. `needs_reconciliation`: Tác vụ cần đối soát sau khi Service Worker bị ngắt giữa chừng.
10. `completed`: Hoàn thành thành công, đã thu nhận kết quả.
11. `partial`: Hoàn thành một phần (trong batch có prompt thành công, có prompt lỗi).
12. `failed`: Thất bại sau khi đã thử lại tối đa số lần cho phép (max retries).
13. `cancelled`: Hủy bỏ bởi người dùng.

---

## 3. Cơ chế chịu lỗi & Đối soát (Reconciliation)

Trong môi trường Manifest V3, trình duyệt Chrome có thể tắt Service Worker bất cứ lúc nào khi rảnh để tiết kiệm RAM. AI Workflow Studio giải quyết triệt để vấn đề này:

1. **Checkpointing**: Mỗi khi Queue Item chuyển đổi trạng thái, thông tin được ghi ngay vào bảng `jobs`, `queue_items` và `journal` trong IndexedDB.
2. **Boot-Time Reconciliation**: Khi Service Worker khởi động lại hoặc mở Side Panel, `QueueEngine.bootReconciliation()` tự động quét tất cả các tác vụ đang ở trạng thái `submitting` hoặc `running`.
3. **Chống trùng lặp**: Các tác vụ nghi vấn được chuyển sang `needs_reconciliation` để kiểm tra kết quả thực tế trên tab provider trước khi quyết định gửi lại, tuyệt đối không tự động submit lại bừa bãi gây tiêu tốn quota.

---

## 4. Công cụ trực quan và Đồ thị DAG (Workflow Engine)

- Sử dụng cấu trúc Directed Acyclic Graph (DAG).
- Thuật toán sắp xếp Topo (Kahn's Algorithm) phát hiện chu trình (cycle detection).
- Ràng buộc cổng kiểu dữ liệu (Port Type Safety): `text`, `image`, `video`, `frame`, `any`.
- Tham chiếu biến chéo `@slug`: Cho phép các node phía sau đọc kết quả trực tiếp của các node phía trước thông qua slug định danh.
- Rẽ nhánh điều kiện (Condition Node): Điều hướng luồng thực thi và tự động bỏ qua (skip) các nhánh con không thỏa điều kiện.
