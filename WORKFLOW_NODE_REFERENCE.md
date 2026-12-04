# AI Workflow Studio — Danh mục 18 khối quy trình (WORKFLOW_NODE_REFERENCE.md)

Tài liệu tham chiếu chi tiết 18 loại Node được triển khai trong công cụ **Visual Workflow Editor** của AI Workflow Studio.

---

## Bảng tổng hợp 18 Node Types

| STT | Tên Node | Định danh Type | Phân loại | Cổng vào (Inputs) | Cổng ra (Outputs) | Chức năng chính |
|---|---|---|---|---|---|---|
| 1 | **Google Flow Generate** | `flow_generate` | Generator | `prompt` (text), `ref_media` (image) | `output` (video/image) | Sinh video Veo 2 / ảnh Imagen 3 qua Google Flow |
| 2 | **ChatGPT** | `chatgpt` | Generator | `prompt` (text), `ref_image` (image) | `output` (image) | Sinh ảnh qua DALL-E 3 hoặc cải thiện prompt |
| 3 | **Grok** | `grok` | Generator | `prompt` (text), `ref_media` (any) | `output` (image/video) | Sinh ảnh/video qua Grok Aurora |
| 4 | **Gemini** | `gemini` | Generator | `prompt` (text), `ref_media` (image) | `output` (image) | Tạo ảnh Imagen 3 qua Google Gemini |
| 5 | **Muse** | `muse` | Generator | `prompt` (text), `ref_video` (video) | `output` (video) | Sinh video điện ảnh qua Muse.ai |
| 6 | **AI Agent** | `ai_agent` | Logic/AI | `text` (text) | `output` (text) | Viết lại prompt, dịch thuật, tóm tắt; chế độ pass-through khi tắt |
| 7 | **Text** | `text` | Data | `text` (text - tùy chọn) | `output` (text) | Chứa văn bản tĩnh hoặc template tham chiếu `@slug` |
| 8 | **Text Extract** | `text_extract` | Transform | `text` (text) | `output` (text) | Trích xuất văn bản qua Marker `{{}}`, Regex hoặc JSON Path |
| 9 | **Reference Media** | `reference_media` | Media | `input` (any) | `output` (image/video) | Nạp ảnh/video từ máy hoặc thư viện cục bộ |
| 10 | **Wait** | `wait` | Utility | `input` (any) | `output` (any) | Tạm dừng N giây giữa các bước thực thi |
| 11 | **Download** | `download` | Export | `input` / `url` (any) | `output` (receipt) | Tải tệp kết quả về máy theo cấu trúc tên tùy chỉnh |
| 12 | **Merge Videos** | `merge_videos` | Media | `video1` (video), `video2` (video) | `output` (video) | Ghép nối các đoạn video client-side |
| 13 | **Telegram** | `telegram` | Integration | `text` (text), `media` (any) | `output` (receipt) | Gửi thông báo/kết quả tới Telegram Bot & Channel |
| 14 | **Note / Group** | `note_group` | Visual | Không | Không | Khung ghi chú và gom nhóm trực quan trên canvas |
| 15 | **Transform** | `transform` | Media | `image` (image) | `output` (image) | Cắt, xoay, đổi kích thước, chuyển định dạng JPG/PNG/WebP |
| 16 | **Condition** | `condition` | Logic | `input` (any) | `true` (any), `false` (any) | So sánh giá trị và phân nhánh điều hướng luồng |
| 17 | **Merge Data** | `merge_data` | Data | Đa cổng `in_1`, `in_2`,... | `output` (collection) | Gom nhiều đầu vào thành một mảng dữ liệu có thứ tự |
| 18 | **Output** | `output` | Terminal | `input` (any) | Không | Màn hình hiển thị kết quả cuối cùng, xem trước & sao chép |

---

## Chi tiết các node quan trọng

### Node 6: AI Agent
- **Chế độ hoạt động**:
  - `useAi: false` -> Chế độ **Pass-through**: Giữ nguyên đầu vào không chỉnh sửa.
  - `useAi: true` -> Tự động tối ưu hóa prompt, bổ sung mô tả ánh sáng cinematic, độ chi tiết 8K.

### Node 8: Text Extract
- **Chế độ**:
  - `marker`: Trích xuất đoạn văn nằm giữa hai ký hiệu (ví dụ `{{` và `}}`).
  - `regex`: Trích xuất chuỗi regex có capture group an toàn (không dùng `eval`).
  - `json_path`: Đọc trường dữ liệu cụ thể từ chuỗi JSON đầu vào.

### Node 16: Condition
- Hỗ trợ các phép so sánh an toàn: `equals`, `contains`, `not_empty`.
- Khi điều kiện thỏa mãn: Cổng `true` phát tín hiệu, toàn bộ nhánh nối với cổng `false` tự động chuyển trạng thái `skipped`.
- Khi điều kiện không thỏa: Cổng `false` phát tín hiệu, toàn bộ nhánh nối với cổng `true` bị bỏ qua.

### Tham chiếu Slug `@slug`
Mỗi node có thể đặt một `slug` riêng biệt (ví dụ `@hero_prompt`). Bất kỳ node nào phía sau trong luồng chỉ cần gõ `@hero_prompt` trong cấu hình, DAG engine sẽ tự động thay thế bằng kết quả thực tế của node đó khi chạy.
