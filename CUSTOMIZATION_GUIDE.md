# AI Workflow Studio — Hướng dẫn cá nhân hóa thương hiệu (CUSTOMIZATION_GUIDE.md)

Tài liệu hướng dẫn cá nhân hóa tên sản phẩm, biểu tượng logo, bảng màu giao diện, các mẫu quy trình (templates) và cấu hình mặc định của **AI Workflow Studio**.

---

## 1. Thay đổi tên sản phẩm & Logo (Branding)

Toàn bộ thông tin nhận diện thương hiệu được tập trung trong tệp:
`c:\Users\Admin\extension\src\shared\branding.ts`

```typescript
export const BRANDING: ProductBranding = {
  name: "Tên sản phẩm của bạn",        // Ví dụ: "Nexus AI Studio"
  shortName: "Nexus",
  tagline: "Khẩu hiệu của bạn",
  version: "1.0.0",
  author: "Tên tác giả / Công ty",
  website: "https://yourwebsite.com",
  repository: "https://github.com/...",
  colors: {
    primary: "#6366f1",                // Màu chủ đạo (Indigo)
    primaryHover: "#4f46e5",
    accent: "#818cf8",
    bgDark: "#0f172a",
    bgLight: "#ffffff",
  },
  logos: {
    icon16: "icons/icon-16.png",
    icon32: "icons/icon-32.png",
    icon48: "icons/icon-48.png",
    icon128: "icons/icon-128.png",
    svgLogo: `<svg ...></svg>`,
  },
};
```

---

## 2. Thay đổi màu sắc giao diện (Design System)

Bảng màu CSS được định nghĩa tại:
`c:\Users\Admin\extension\src\shared\styles.css`

Chỉnh sửa các biến CSS tại `:root`:
- `--accent`: Màu nút bấm chính và đường viền active.
- `--bg-primary`: Màu nền tổng thể Side Panel và Canvas.
- `--bg-secondary`: Màu thẻ Card và Node trên bảng vẽ.

---

## 3. Thay đổi thiết lập mặc định hệ thống

Tập trung tại:
`c:\Users\Admin\extension\src\shared\config.ts`

- `defaultLanguage`: `'vi'` hoặc `'en'`.
- `queue.defaultConcurrency`: Giới hạn số tác vụ chạy đồng thời (mặc định: 2).
- `queue.delayBetweenRequestsMs`: Khoảng thời gian giãn cách giữa các lượt gửi (mặc định: 3000ms).
- `features`: Bật/tắt các module tính năng: `enableMCP`, `enableStudio`, `enableTelegram`,...

---

## 4. Tùy biến gói mẫu sẵn có (Template Packs & Store)

Để bổ sung thêm các Workflow hoặc Prompt mẫu có sẵn vào cửa hàng cục bộ (Local Store), chỉnh sửa danh sách tại:
`c:\Users\Admin\extension\src\sidepanel\tabs\StoreTab.tsx` (mảng `LOCAL_STORE_CATALOG`).

---

## 5. Build lại sau khi chỉnh sửa

Sau khi sửa đổi mã nguồn hoặc nhận diện thương hiệu, chỉ cần chạy lại lệnh:
```bash
npm run build
```
Thư mục `dist/` sẽ tự động cập nhật ngay lập tức. Sau đó vào `chrome://extensions/` bấm nút **Tải lại** (**Reload**) trên card extension.
