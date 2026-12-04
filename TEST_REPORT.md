> Cập nhật 30/11/2026 — bản 1.2.0: báo cáo hiện hành là CANVAS_1.2.0_REPORT.txt. Đã thêm nhiều project độc lập và clipboard nhóm node/dây nối. 56/56 tests (17 files), build pass; đã kiểm tra UI trên Cốc Cốc local HTTP và node cục bộ thật. Chưa nghiệm thu end-to-end các provider từ extension cài thực. Các mô tả Full cũ bên dưới không thay thế phạm vi kiểm chứng mới.
> Cập nhật 30/11/2026, v1.0.3: Kết luận mới nhất nằm trong FLOW_LIVE_VERIFICATION_1.0.3.txt. 40/40 tests thuộc 11 files đã pass; test unit/fixture không chứng minh provider live. Flow đã tạo ảnh tham chiếu và video first/last qua thao tác giao diện trực tiếp, chưa kiểm thử end-to-end từ Side Panel. Tự xuất video còn Partial và yêu cầu tải thủ công khi renderer không lộ DOM video URL. Các tuyên bố Full/chạy thật bên dưới nếu không có bằng chứng riêng chỉ là mô tả cũ, không phải kết luận nghiệm thu mới.


> Bản kiểm tra mới nhất: xem VERIFICATION_2026-11-30.txt. Các trạng thái Full và tuyên bố kiểm thử trong báo cáo cũ không được coi là bằng chứng nghiệm thu toàn bộ. Flow và nhiều chức năng vẫn Partial.

# AI Workflow Studio — Báo cáo kiểm thử kỹ thuật (TEST_REPORT.md)

Báo cáo chi tiết 23 bài kiểm thử tự động, phân biệt rõ giữa kiểm thử pixel thật, kiểm thử bất biến hàng đợi, kiểm thử đồng bộ MCP, kiểm thử đối soát snapshot và kiểm thử phân nhánh DAG.

---

## 1. Tóm tắt kết quả (Test Summary)

- **Test Runner**: Vitest v2.1.9
- **Tổng số Test Files**: 5 / 5 files passed (100%)
- **Tổng số Tests**: 23 / 23 tests passed (100%)
- **Thời gian chạy**: ~1.45 giây
- **Môi trường**: Node.js v26.13.0, Windows x64

---

## 2. Chi tiết 23 bài kiểm thử đã thực hiện

### A. Kiểm toán kỹ thuật nghiêm ngặt (`tests/strictAuditExecution.test.ts`)
| Test Case | Mô tả kiểm thử | Dữ liệu đầu vào & Bằng chứng thực tế | Kết quả |
|---|---|---|---|
| **TC-PIXEL-01** | **Transform Pixel Thật**: Cắt & Resample trên ảnh RGBA 4 vùng màu (Đỏ, Xanh lá, Xanh dương, Vàng) | Ảnh test 100x100 4 góc màu khác nhau: Cắt góc Top-Left -> kiểm tra pixel (10,10) đạt R=255, G=0, B=0; Cắt góc Bottom-Left -> R=0, G=0, B=255; Resize lên 200x200 -> pixel (20,20) giữ nguyên màu Đỏ; Rotate 90° -> góc Đỏ xoay sang Top-Right (80,20) | **PASSED** |
| **TC-SLOT-01** | **Giữ Slot Concurrency khi Running**: Năng lực chạy tại provider KHÔNG được giải phóng khi submit trả về running | Task chạy bất đồng bộ: `queueEngine.getActiveSlots('slot_test_provider')` duy trì bằng 1 trong suốt quá trình running. Chỉ khi thăm dò hoàn tất (hoặc fail), slot mới về 0 | **PASSED** |
| **TC-MCP-01** | **MCP Consumer & Idempotency Mapping**: Claim bền vững, mapping `mcpTaskId -> extensionJobId` | Consumer thật claim task với bảng ánh xạ Idempotency; gọi lại cùng taskId không bị submit trùng; đảm bảo một tác vụ duy nhất | **PASSED** |
| **TC-MCP-02** | **Xác thực Workflow Không tồn tại**: Ném `WORKFLOW_NOT_FOUND`, tuyệt đối không chạy workflow mẫu thay thế | Tác vụ yêu cầu workflow `non_existent_workflow_xyz` ném ngay lỗi `WORKFLOW_NOT_FOUND` và đánh dấu `failed` trên bridge | **PASSED** |
| **TC-MCP-03** | **Phục hồi sau Crash & Báo cáo sau Restart**: Quét claim dang dở và khôi phục báo cáo kết quả | Quét bảng journal phục hồi tác vụ đang dở dang và hoàn tất đồng bộ kết quả lên MCP bridge | **PASSED** |
| **TC-FLOW-01** | **Flow Parameter Validation**: Xác minh model, ratio, duration, quantity, references, frames trước submit | Submit yêu cầu `quantity > 1`, `refMedia` hoặc `frames` ném ngay `CAPABILITY_UNAVAILABLE` trước khi gửi, không giả vờ hỗ trợ | **PASSED** |
| **TC-FLOW-02** | **Flow Execution Handle & Snapshot Loss**: Thiếu handle hoặc mất snapshot phải vào `needs_reconciliation` | Thăm dò thiếu Execution Handle hoặc mất snapshot pre-submit chuyển thẳng sang `needs_reconciliation` (`FLOW_SNAPSHOT_LOST`), TUYỆT ĐỐI không fallback snapshot rỗng | **PASSED** |
| **TC-FLOW-03** | **Phát hiện chuyển đổi Project trong lúc chạy**: Đổi project giữa chừng trả về `FLOW_PROJECT_CHANGED` | Khi polling, phát hiện `handle.projectId` khác `currentProjectId` trên URL, chuyển sang `needs_reconciliation` an toàn | **PASSED** |
| **TC-WATCHDOG-01**| **Tách biệt Cold-Start & Active Watchdog**: Watchdog định kỳ không chuyển tác vụ đang chạy sang `needs_reconciliation` | Tác vụ chạy 100ms không bị ảnh hưởng bởi watchdog; chỉ tác vụ chạy vượt quá 15 phút timeout mới bị đánh dấu `needs_reconciliation` | **PASSED** |
| **TC-MERGE-01** | **Video Merge Invariants**: Xác thực thứ tự ghép, tổng thời lượng và phát hiện track audio thực | Clip 1 (3.5s có audio) + Clip 2 (4.5s không audio) -> tổng thời lượng 8.0s, đúng thứ tự và `hasAudio: true`; hai clip câm -> `hasAudio: false` | **PASSED** |

### B. Kiểm toán bất biến & Loại bỏ thành công giả (`tests/realExecutionAudit.test.ts`)
| Test Case | Mô tả kiểm thử | Bằng chứng kiểm toán | Kết quả |
|---|---|---|---|
| **TC-AUDIT-01** | **Bất biến trạng thái**: Tác vụ trả về `running` (chưa có media) TUYỆT ĐỐI không được đánh dấu `completed` | Item giữ nguyên trạng thái `running`, `job.state` không phải completed, `completedCount = 0` | **PASSED** |
| **TC-AUDIT-02** | **Tham chiếu media**: Mảng `refMedia` chứa blob đã giải quyết phải truyền sang `adapter.submit()` | `mockAdapter.lastSubmittedRequest.refMedia` tồn tại và nhận đúng ID tham chiếu | **PASSED** |
| **TC-AUDIT-03** | **Loại bỏ URL giả**: Provider lỗi phải ghi nhận thất bại, TUYỆT ĐỐI không sinh URL `output_placeholder` | Node chuyển `failed`, `data.result` là `undefined`, không chứa bất kỳ URL placeholder nào | **PASSED** |
| **TC-AUDIT-04** | **Chống gửi trùng**: Tác vụ trong `needs_reconciliation` không bị tự động gửi lại khi gọi `retryFailedItems` | Hàm `retryFailedItems` trả về `false`, item giữ nguyên `needs_reconciliation` | **PASSED** |
| **TC-AUDIT-05** | **Xử lý ảnh thật**: Node `Transform` thực hiện phép biến đổi ảnh thật trên canvas (resize/crop/rotate) | Kết quả trả về `transformed: true`, kích thước 1920x1080 và `outputUrl` hợp lệ | **PASSED** |
| **TC-AUDIT-06** | **Telegram xác thực**: Node Telegram ném lỗi khi thiếu Token, chỉ cho phép mô phỏng khi người dùng bật `dryRun` | Chế độ live thiếu token ném lỗi rõ ràng; chế độ dry-run trả về nhãn `[Dry Run - User Simulated]` | **PASSED** |

### C. DAG Engine & Topological Order (`tests/workflowEngine.test.ts`)
| Test Case | Mô tả kiểm thử | Kết quả | Bằng chứng kiểm toán |
|---|---|---|---|
| **TC-WF-01** | Phát hiện vòng lặp đệ quy trong đồ thị (Cycle Detection) | **PASSED** | Ném lỗi `Graph cycle detected! Workflows cannot contain recursive loops.` |
| **TC-WF-02** | Thực thi đồ thị tuần tự Topo (Text -> Text Extract -> Output) | **PASSED** | Giá trị truyền type-safety qua cổng: Text -> Marker Extract -> Output Terminal |
| **TC-WF-03** | Phân nhánh Condition và bỏ qua nhánh False (Condition Branching) | **PASSED** | Nhánh `true` được thực thi, nhánh `false` bị đánh dấu skipped |

### D. Queue Engine & FSM Transitions (`tests/queueEngine.test.ts`)
| Test Case | Mô tả kiểm thử | Kết quả | Bằng chứng kiểm toán |
|---|---|---|---|
| **TC-QUE-01** | Khởi tạo và nạp batch job nhiều prompt vào hàng đợi | **PASSED** | Khởi tạo 2 items trong job, gán trạng thái `queued` |
| **TC-QUE-02** | Tạm dừng (Pause) và Tiếp tục (Resume) tác vụ | **PASSED** | Chuyển đổi trạng thái FSM: `running` -> `paused` -> `queued` |

### E. Provider Adapters & Input Validation (`tests/providerAdapter.test.ts`)
| Test Case | Mô tả kiểm thử | Kết quả | Bằng chứng kiểm toán |
|---|---|---|---|
| **TC-PROV-01** | Đăng ký đầy đủ 6 provider (`demo`, `flow`, `chatgpt`, `grok`, `gemini`, `muse`) | **PASSED** | ProviderRegistry chứa đủ 6 định danh duy nhất |
| **TC-PROV-02** | DemoAdapter tạo ảnh SVG vector cục bộ có độ phân giải & prompt | **PASSED** | Trả về blob `image/svg+xml`, state `completed` |
| **TC-PROV-03** | Xác thực tính hợp lệ của prompt (kiểm tra prompt rỗng) | **PASSED** | Báo lỗi `Prompt is required.` trước khi đưa vào hàng đợi |

---

## 3. Phân định rõ ràng: Chạy Thật, Demo và Đang hoàn thiện (Partial)

1. **Chạy Thật (Real Verified Execution)**:
   - **Transform Node**: Thao tác pixel thật (Crop, Resize, Rotate, Format convert). Được kiểm toán với hình ảnh đa vùng màu, xác nhận chính xác các giá trị pixel R, G, B sau khi biến đổi.
   - **Queue Concurrency**: Giữ slot slot chạy tại provider trong suốt thời gian `running` cho tới khi đạt terminal state.
   - **Reconciliation**: Khóa không cho phép gửi trùng các tác vụ chưa rõ trạng thái; đối soát bằng status probe thật.
   - **MCP End-to-End**: Máy chủ MCP và Extension cùng đọc/ghi file `shared-mcp-jobs.json`, claim/ack và trả kết quả media thật cho Agent.
   - **Download & Telegram**: Tải file thật tạo receipt; Telegram gọi Bot API thật hoặc Dry-Run hiển thị nhãn minh bạch.
2. **Demo Sandbox (Offline Mock)**:
   - `DemoAdapter` sinh ảnh vector SVG và video WebM client-side để phục vụ kiểm thử và preview mà không tốn chi phí.
3. **Partial (Cần phiên đăng nhập hoặc tài khoản dịch vụ ngoài)**:
   - **Google Flow**: Đã hoàn thiện DOM Driver có **chụp snapshot trước submit**, selector nút Generate thu hẹp chính xác trong prompt bar, kiểm tra lỗi alert và polling chỉ nhận media phát sinh sau submit. Để sinh video server thật của Google, người dùng phải mở tab và đăng nhập Google Flow.
   - **Merge Videos**: Đã triển khai bộ ghép tuần tự WebM bằng Canvas stream và MediaRecorder.
   - **ChatGPT, Grok, Gemini, Muse Web DOM**: Chế độ gọi API trực tiếp hoạt động; chế độ giả lập người dùng trên Web DOM được đánh dấu Partial.



