

> Bản kiểm tra mới nhất: xem VERIFICATION_2026-11-30.txt. Các trạng thái Full và tuyên bố kiểm thử trong báo cáo cũ không được coi là bằng chứng nghiệm thu toàn bộ. Flow và nhiều chức năng vẫn Partial.

# AI Workflow Studio — Báo cáo hỗ trợ Provider (PROVIDER_SUPPORT.md)

Tài liệu chi tiết về năng lực thực tế, phương thức kết nối, khả năng hỗ trợ và giới hạn của từng AI Provider trong **AI Workflow Studio**.

---

## Bảng tổng quan năng lực (Capabilities Matrix)

| Provider | Chế độ tích hợp | Text to Image | Text to Video | Image to Video | First/Last Frame | Ref Media | Tỉ lệ khung hình (Aspect Ratios) | Thời lượng video |
|---|---|---|---|---|---|---|---|---|
| **Demo Provider** | Cục bộ / Offline | Có (SVG/Canvas) | Có (WebM) | Có | Có | Tối đa 6 ảnh | 16:9, 9:16, 1:1, 4:3, 3:4 | 3s, 5s, 10s |
| **Google Flow** | Web Tab Session | Có (Imagen 3) | Có (Veo 2) | Có | Có | Tối đa 4 ảnh, 1 video | 16:9, 9:16, 1:1 | 5s, 6s, 8s |
| **ChatGPT (OpenAI)** | Web Session / API | Có (DALL-E 3) | Không | Không | Không | Tối đa 4 ảnh | 16:9, 9:16, 1:1 | N/A |
| **Grok (xAI)** | Web Session / API | Có (Aurora) | Có (Preview) | Có | Không | Tối đa 4 ảnh | 16:9, 9:16, 1:1 | 5s |
| **Gemini (Google)** | Web Session / API | Có (Imagen 3) | Không | Không | Không | Tối đa 4 ảnh | 16:9, 9:16, 1:1, 4:3 | N/A |
| **Muse (muse.ai)** | Web Session | Có | Có | Có | Không | Tối đa 2 ảnh, 1 video | 16:9, 9:16 | 4s, 8s |

---

## Chi tiết từng Provider

### 1. Demo Sandbox Provider (Cục bộ & Offline)
- **Mục đích**: Phục vụ phát triển, thử nghiệm quy trình, kiểm thử tự động CI/CD và sử dụng khi không có mạng hoặc chưa đăng nhập tài khoản.
- **Cách thức hoạt động**: Tạo ảnh trực tiếp bằng vector SVG độ nét cao và tạo luồng video WebM client-side.
- **Ưu điểm**: Hoạt động 100% tức thì, không tốn credit, không phụ thuộc máy chủ bên ngoài.

### 2. Google Flow (`https://flow.google.com`)
- **Mục đích**: Tạo video điện ảnh thế hệ mới với Veo 2 và ảnh Imagen 3.
- **Phương thức kết nối**: Sử dụng phiên đăng nhập người dùng trên tab Google Flow đang mở.
- **Lưu ý quan trọng**: Tiện ích không lưu mật khẩu hay token Google. Người dùng chỉ cần mở trang `flow.google.com` và đăng nhập tài khoản của mình. Khi chưa có tab, extension sẽ chuyển trạng thái sang `needs_user_action`.

### 3. ChatGPT (`chatgpt.com` & OpenAI API)
- **Mục đích**: Tạo ảnh nghệ thuật với DALL-E 3, cải thiện và mở rộng prompt.
- **Phương thức kết nối**:
  1. *Chế độ API (Khuyên dùng)*: Nhập `OpenAI API Key` trong Settings để gọi trực tiếp endpoint `api.openai.com/v1/images/generations`.
  2. *Chế độ Web Session*: Điều khiển thông qua tab `chatgpt.com` đang hoạt động.

### 4. Grok (`grok.com` & xAI API)
- **Mục đích**: Sinh ảnh phong cách Aurora và video ngắn thử nghiệm.
- **Phương thức kết nối**: Qua phiên trình duyệt `grok.com` hoặc cấu hình `xAI API Key`.

### 5. Google Gemini (`gemini.google.com` & AI Studio API)
- **Mục đích**: Xử lý prompt đa thể thức (Multimodal) và tạo ảnh chất lượng cao qua Imagen 3.
- **Phương thức kết nối**: Hỗ trợ Google AI Studio API Key (`generativelanguage.googleapis.com`) hoặc tab web Gemini.

### 6. Muse (`muse.ai`)
- **Mục đích**: Sinh và xử lý video trên nền tảng Muse.
- **Phương thức kết nối**: Tab web người dùng trên `muse.ai`.

