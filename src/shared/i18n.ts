/**
 * Internationalization (i18n) Engine
 * Full bilingual support: Vietnamese (vi) and English (en)
 */

export type Language = 'vi' | 'en';

export const DICTIONARY = {
  vi: {
    // Navigation
    'nav.gen': 'Tạo nội dung (Gen)',
    'nav.workflow': 'Quy trình (Workflow)',
    'nav.studio': 'Motion Studio',
    'nav.tasks': 'Tác vụ (Tasks)',
    'nav.prompts': 'Thư viện Prompt',
    'nav.photos': 'Thư viện Ảnh/Video',
    'nav.templates': 'Mẫu (Templates)',
    'nav.store': 'Cửa hàng (Store)',
    'nav.history': 'Lịch sử (History)',
    'nav.tools': 'Công cụ (Tools)',
    'nav.settings': 'Cài đặt (Settings)',
    'nav.openFull': 'Mở trang rộng',

    // Gen
    'gen.title': 'Tạo ảnh và video',
    'gen.provider': 'Nhà cung cấp (Provider)',
    'gen.model': 'Mô hình (Model)',
    'gen.mediaType': 'Loại nội dung',
    'gen.typeImage': 'Hình ảnh',
    'gen.typeVideo': 'Video',
    'gen.ratio': 'Tỉ lệ khung hình',
    'gen.duration': 'Thời lượng',
    'gen.quantity': 'Số lượng kết quả',
    'gen.promptPlaceholder': 'Nhập prompt tại đây... Mỗi prompt phân cách bằng một dòng trống để tạo theo lô.',
    'gen.referenceImages': 'Ảnh / Video tham chiếu',
    'gen.refMode': 'Chế độ tham chiếu',
    'gen.refModeAll': 'Tất cả prompt',
    'gen.refModeSequential': 'Tuần tự từng prompt',
    'gen.refModeNone': 'Không dùng',
    'gen.addFiles': 'Thêm media',
    'gen.importPrompts': 'Nhập TXT/CSV/JSON',
    'gen.generateBtn': 'Bắt đầu tạo',
    'gen.queueCounter': 'Dự kiến: {count} tác vụ',
    'gen.draftSaved': 'Đã lưu bản nháp',

    // Queue & States
    'state.draft': 'Bản nháp',
    'state.validating': 'Đang kiểm tra',
    'state.queued': 'Trong hàng đợi',
    'state.preparing': 'Đang chuẩn bị',
    'state.submitting': 'Đang gửi đi',
    'state.running': 'Đang xử lý',
    'state.paused': 'Tạm dừng',
    'state.needs_user_action': 'Cần bạn thao tác',
    'state.needs_reconciliation': 'Cần đối soát',
    'state.completed': 'Hoàn thành',
    'state.partial': 'Thành công một phần',
    'state.failed': 'Thất bại',
    'state.cancelled': 'Đã hủy',

    // Controls
    'btn.start': 'Bắt đầu',
    'btn.pause': 'Tạm dừng',
    'btn.resume': 'Tiếp tục',
    'btn.stop': 'Dừng lại',
    'btn.retry': 'Thử lại',
    'btn.retryFailed': 'Thử lại các mục lỗi',
    'btn.download': 'Tải xuống',
    'btn.delete': 'Xóa',
    'btn.save': 'Lưu',
    'btn.cancel': 'Hủy bỏ',
    'btn.copy': 'Sao chép',
    'btn.export': 'Xuất tệp',
    'btn.import': 'Nhập tệp',

    // Workflow
    'wf.title': 'Quy trình trực quan (Visual Workflow)',
    'wf.addNode': 'Thêm khối (Node)',
    'wf.runAll': 'Chạy toàn bộ',
    'wf.runSelected': 'Chạy khối đã chọn',
    'wf.clearCanvas': 'Xóa bảng vẽ',
    'wf.exportJson': 'Xuất JSON',
    'wf.importJson': 'Nhập JSON',
    'wf.saveTemplate': 'Lưu thành mẫu',
    'wf.autoLayout': 'Tự sắp xếp',
    'wf.fitView': 'Căn chỉnh vừa màn hình',

    // Tools
    'tools.angles': 'Góc máy (Angles)',
    'tools.effects': 'Hiệu ứng phong cách (Effects)',
    'tools.split': 'Cắt video (Video Split)',
    'tools.watermark': 'Xử lý Watermark',

    // Common
    'common.empty': 'Không có dữ liệu',
    'common.loading': 'Đang tải...',
    'common.error': 'Có lỗi xảy ra',
    'common.success': 'Thành công',
    'common.actions': 'Hành động',
    'common.search': 'Tìm kiếm...',
  },
  en: {
    // Navigation
    'nav.gen': 'Generation (Gen)',
    'nav.workflow': 'Workflows',
    'nav.studio': 'Motion Studio',
    'nav.tasks': 'Tasks',
    'nav.prompts': 'Prompt Library',
    'nav.photos': 'Media Library',
    'nav.templates': 'Templates',
    'nav.store': 'Store',
    'nav.history': 'History & Logs',
    'nav.tools': 'Tools',
    'nav.settings': 'Settings',
    'nav.openFull': 'Open Full Page',

    // Gen
    'gen.title': 'Generate Image & Video',
    'gen.provider': 'Provider',
    'gen.model': 'Model',
    'gen.mediaType': 'Media Type',
    'gen.typeImage': 'Image',
    'gen.typeVideo': 'Video',
    'gen.ratio': 'Aspect Ratio',
    'gen.duration': 'Duration',
    'gen.quantity': 'Output Quantity',
    'gen.promptPlaceholder': 'Enter prompt here... Separate multiple prompts with blank lines for batch run.',
    'gen.referenceImages': 'Reference Media',
    'gen.refMode': 'Reference Mapping',
    'gen.refModeAll': 'All Prompts',
    'gen.refModeSequential': 'Sequential',
    'gen.refModeNone': 'None',
    'gen.addFiles': 'Add Media',
    'gen.importPrompts': 'Import TXT/CSV/JSON',
    'gen.generateBtn': 'Start Generation',
    'gen.queueCounter': 'Estimated: {count} tasks',
    'gen.draftSaved': 'Draft auto-saved',

    // Queue & States
    'state.draft': 'Draft',
    'state.validating': 'Validating',
    'state.queued': 'Queued',
    'state.preparing': 'Preparing',
    'state.submitting': 'Submitting',
    'state.running': 'Running',
    'state.paused': 'Paused',
    'state.needs_user_action': 'Needs User Action',
    'state.needs_reconciliation': 'Needs Reconciliation',
    'state.completed': 'Completed',
    'state.partial': 'Partially Completed',
    'state.failed': 'Failed',
    'state.cancelled': 'Cancelled',

    // Controls
    'btn.start': 'Start',
    'btn.pause': 'Pause',
    'btn.resume': 'Resume',
    'btn.stop': 'Stop',
    'btn.retry': 'Retry',
    'btn.retryFailed': 'Retry Failed',
    'btn.download': 'Download',
    'btn.delete': 'Delete',
    'btn.save': 'Save',
    'btn.cancel': 'Cancel',
    'btn.copy': 'Copy',
    'btn.export': 'Export',
    'btn.import': 'Import',

    // Workflow
    'wf.title': 'Visual Workflow Editor',
    'wf.addNode': 'Add Node',
    'wf.runAll': 'Run All',
    'wf.runSelected': 'Run Selected',
    'wf.clearCanvas': 'Clear Canvas',
    'wf.exportJson': 'Export JSON',
    'wf.importJson': 'Import JSON',
    'wf.saveTemplate': 'Save as Template',
    'wf.autoLayout': 'Auto Layout',
    'wf.fitView': 'Fit View',

    // Tools
    'tools.angles': 'Camera Angles',
    'tools.effects': 'Style Effects',
    'tools.split': 'Video Splitter',
    'tools.watermark': 'Watermark Inpaint/Crop',

    // Common
    'common.empty': 'No data found',
    'common.loading': 'Loading...',
    'common.error': 'An error occurred',
    'common.success': 'Success',
    'common.actions': 'Actions',
    'common.search': 'Search...',
  },
};

let currentLang: Language = 'vi';

export function setLanguage(lang: Language) {
  currentLang = lang;
}

export function getLanguage(): Language {
  return currentLang;
}

export function t(key: keyof typeof DICTIONARY['vi'], params?: Record<string, string | number>): string {
  const dict = DICTIONARY[currentLang] || DICTIONARY['vi'];
  let text = dict[key] || DICTIONARY['en'][key] || String(key);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return text;
}
