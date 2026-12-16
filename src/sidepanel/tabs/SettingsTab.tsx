import React, { useState, useEffect } from 'react';
import { getSettings, saveSettings, ExtensionSettings, DEFAULT_SETTINGS } from '../../storage/chromeStorage';
import { setLanguage } from '../../shared/i18n';
import { db } from '../../storage/db';
import { syncAniNailCatalog, testAniNailConnection } from '../../integrations/aninail/shopifyAdmin';
import { importDragonCatalog } from '../../integrations/catalog/catalogImport';
import { syncDragonCatalog, testDragonCatalogConnection } from '../../integrations/catalog/dragonApi';
import { syncCatalogToGoogleSheet, testGoogleSheetBridge } from '../../integrations/catalog/googleSheetSync';
import { runSelectedCatalogProducts } from '../../integrations/catalog/selectedProductRunner';
import { addLogoAndFinalize, decideA2Run, exportApprovedFlow1080, syncA2RunsToSheet } from '../../pipeline/a2Agent';
import { pipelineRunStore } from '../../pipeline/pipelineRunStore';
import { PIPELINE_STATE_LABELS, type PipelineRun } from '../../pipeline/schema';
import { Save, Download, Upload, Shield, Globe, Moon, Sun, Cpu, RefreshCw, Database, CheckCircle2, Play } from 'lucide-react';

function aniErrorMessage(code: string): string {
  const messages: Record<string, string> = {
    ANI_BRIDGE_TOKEN_REQUIRED: 'Nhập khóa kết nối local MCP bridge.',
    ANI_LOOPBACK_ACCESS_DENIED: 'Trình duyệt đang chặn truy cập loopback. Mở chrome://settings/content/localNetworkAccess, đặt Loopback network thành Allow cho AI Workflow Studio rồi thử lại.',
    ANI_BRIDGE_UNAVAILABLE_DENIED: 'Quyền loopback đang bị từ chối. Mở chrome://settings/content/localNetworkAccess và đặt Loopback network thành Allow cho AI Workflow Studio.',
    ANI_BRIDGE_UNAVAILABLE_GRANTED: 'Quyền loopback đã được cấp nhưng extension chưa gọi được bridge. Mở http://127.0.0.1:8765/ để xác nhận bridge đang chạy và kiểm tra quyền truy cập site của extension.',
    ANI_BRIDGE_UNAVAILABLE_PROMPT: 'Trình duyệt chưa cấp quyền loopback. Bấm lại nút để kích hoạt yêu cầu; nếu không hiện hộp thoại, mở chrome://settings/content/localNetworkAccess và đặt Loopback network thành Allow.',
    ANI_BRIDGE_UNAVAILABLE_UNKNOWN: 'Không gọi được bridge tại 127.0.0.1:8765. Kiểm tra bridge ở http://127.0.0.1:8765/; nếu trang báo đang chạy, mở chrome://settings/content/localNetworkAccess và cho phép Loopback network.',
    ANI_BRIDGE_NOT_CONFIGURED: 'Chưa đặt ANINAIL_BRIDGE_TOKEN trong mcp-server/.env.',
    ANI_BRIDGE_TOKEN_INVALID: 'Khóa kết nối không khớp với MCP bridge.',
    ANI_SHOPIFY_TOKEN_TIMEOUT: 'Shopify không phản hồi khi cấp token trong thời hạn cho phép. Kiểm tra mạng của máy đang chạy bridge rồi thử lại.',
    ANI_SHOPIFY_API_TIMEOUT: 'Shopify không trả đầy đủ dữ liệu API trong thời hạn cho phép. Thử lại sau hoặc kiểm tra kết nối internet của máy chạy bridge.',
    ANI_BRIDGE_REQUEST_FAILED: 'Bridge không hoàn tất yêu cầu. Khởi động lại bridge rồi thử lại.',
    ANI_BRIDGE_STREAMING_NOT_SUPPORTED_RESTART_BRIDGE: 'Bridge đang chạy bản cũ. Cập nhật bridge từ thư mục mcp-server rồi khởi động lại.',
    ANI_BRIDGE_STREAM_UNAVAILABLE: 'Trình duyệt không mở được luồng dữ liệu từ bridge. Khởi động lại bridge và thử lại.',
    ANI_BRIDGE_STREAM_INVALID_JSON: 'Bridge gửi dữ liệu catalog sai định dạng. Cập nhật bridge rồi thử lại.',
    ANI_BRIDGE_STREAM_INVALID_EVENT: 'Bridge gửi một loại dữ liệu catalog không được hỗ trợ. Cập nhật bridge rồi thử lại.',
    ANI_BRIDGE_STREAM_INCOMPLETE: 'Luồng đồng bộ bị thiếu dữ liệu. Thử lại; catalog cũ vẫn được giữ là bản đồng bộ gần nhất.',
    ANI_BRIDGE_STREAM_INTERRUPTED: 'Luồng đồng bộ bị ngắt giữa chừng. Kiểm tra bridge và mạng rồi thử lại.',
    ANI_BRIDGE_SYNC_TIMEOUT: 'Đồng bộ quá lâu và đã hết thời gian chờ. Chạy lại; dữ liệu đồng bộ gần nhất vẫn được giữ.',
    ANI_SHOPIFY_CONFIG_REQUIRED: 'Thiếu shop domain, Client ID hoặc Client Secret trong mcp-server/.env.',
    ANI_SHOPIFY_DOMAIN_INVALID: 'Shop domain phải có dạng ten-shop.myshopify.com.',
    ANI_SHOPIFY_CREDENTIALS_REQUIRED: 'Thiếu Client ID hoặc Client Secret.',
    ANI_SHOPIFY_CLIENT_CREDENTIALS_INVALID: 'Client ID/Secret không đúng hoặc app chưa được cài vào shop.',
    ANI_SHOPIFY_CREDENTIALS_REJECTED: 'Shopify từ chối thông tin đăng nhập; kiểm tra lại app và credentials.',
    ANI_SHOPIFY_APP_STORE_ORG_MISMATCH: 'App và shop chưa nằm trong cùng Shopify organization. Chuyển chúng về cùng organization rồi thử lại.',
    ANI_SHOPIFY_SCOPE_MUST_BE_READ_PRODUCTS_ONLY: 'Cấu hình app phải có đúng một quyền read_products; bỏ các scope khác rồi phát hành lại version.',
    ANI_SHOPIFY_ACCESS_DENIED_CHECK_SCOPES: 'Shopify từ chối đọc catalog; kiểm tra app đã được cài/cấp read_products chưa.',
    ANI_SHOPIFY_TOKEN_NETWORK_ERROR: 'Không kết nối được máy chủ cấp token của Shopify.',
    ANI_SHOPIFY_API_NETWORK_ERROR: 'Không kết nối được Shopify Admin API.',
    ANI_SHOPIFY_GRAPHQL_QUERY_FAILED: 'Shopify không nhận truy vấn catalog; kiểm tra quyền API và thử lại.',
    ANI_SHOPIFY_CATALOG_LIMIT_EXCEEDED: 'Shopify catalog vượt ngưỡng bảo vệ 100.000 sản phẩm.',
    ANI_SHOPIFY_VARIANT_LIMIT_EXCEEDED: 'Catalog vượt ngưỡng bảo vệ 1.000.000 biến thể.',
    CATALOG_BRIDGE_TOKEN_REQUIRED: 'Nhập khóa kết nối MCP bridge trước khi đồng bộ Google Sheet.',
    CATALOG_BRIDGE_UNAVAILABLE: 'Không gọi được bridge tại 127.0.0.1:8765. Mở trang bridge và kiểm tra nó còn chạy.',
    CATALOG_SHEET_NOT_CONFIGURED: 'Chưa cấu hình Google Apps Script Web App và token trong mcp-server/.env.',
    CATALOG_SHEET_CONFIG_INVALID: 'URL Apps Script phải là HTTPS và kết thúc bằng /macros/s/.../exec.',
    CATALOG_SHEET_ID_NOT_CONFIGURED: 'Apps Script chưa có Spreadsheet ID trong Script Properties.',
    CATALOG_SHEET_TOKEN_INVALID: 'Token trong bridge và Apps Script không trùng nhau.',
    CATALOG_SHEET_TAB_NOT_FOUND: 'Không tìm thấy tab Sheet vận hành. Kiểm tra A1_SHEET_NAME trong Apps Script.',
    CATALOG_SHEET_HEADERS_MISMATCH: 'Tiêu đề hàng 4 của Sheet vận hành chưa khớp mẫu dự án; dữ liệu chưa được ghi.',
    CATALOG_SHEET_SYNC_INCOMPLETE: 'Thiếu một số lô dữ liệu; Sheet cũ được giữ nguyên. Hãy chạy đồng bộ lại.',
    CATALOG_SHEET_BATCH_TOO_LARGE: 'Lô gửi lên quá lớn. Cập nhật bridge mới nhất rồi thử lại.',
    CATALOG_SHEET_NO_CURRENT_ROWS: 'Nguồn này chưa có catalog trong lần đồng bộ gần nhất.',
    CATALOG_SHEET_REQUEST_REJECTED: 'Google Apps Script từ chối yêu cầu; kiểm tra quyền triển khai và cấu hình Sheet.',
    CATALOG_SHEET_BUSY: 'Apps Script đang ghi một lô khác. Mã sẽ chờ và thử an toàn lại; nếu lỗi còn lặp, dùng mã chẩn đoán bên cạnh để xem nhật ký.',
    CATALOG_SHEET_FAILED: 'Apps Script gặp lỗi khi ghi Sheet. Chi tiết và mã lần chạy được đính kèm để tìm đúng nguyên nhân.',
    CATALOG_SHEET_ROW_DUPLICATE: 'Snapshot có mã biến thể lặp; đã dừng trước khi ghi để tránh tạo dòng trùng.',
    CATALOG_SHEET_BATCH_INVALID: 'Bridge nhận lô dữ liệu Sheet không hợp lệ.',
    CATALOG_SHEET_ROW_INVALID: 'Một sản phẩm thiếu mã định danh ổn định; Sheet chưa được cập nhật.',
    CATALOG_SHEET_SYNC_NOT_STARTED: 'Lượt staging chưa bắt đầu. Chạy đồng bộ lại từ đầu.',
    CATALOG_SHEET_SYNC_MISMATCH: 'Các lô không thuộc cùng một lượt đồng bộ. Dữ liệu cũ vẫn được giữ.',
    CATALOG_SHEET_CHUNK_CONFLICT: 'Lô retry khác với dữ liệu đã nhận. Hãy chạy đồng bộ mới từ đầu.',
    CATALOG_SHEET_CHUNK_OUT_OF_ORDER: 'Lô staging đến sai thứ tự. Hãy chạy đồng bộ mới từ đầu.',
    CATALOG_SHEET_SYNC_NOT_FOUND: 'Không tìm thấy lượt staging cần commit. Hãy chạy đồng bộ lại.',
    CATALOG_SHEET_SYNC_EMPTY: 'Lượt đồng bộ không có sản phẩm.',
    CATALOG_SHEET_SELECTION_LIMIT_INVALID: 'Giới hạn lô chọn không hợp lệ.',
    CATALOG_SHEET_ACK_INVALID: 'Dữ liệu xác nhận job không hợp lệ.',
    CATALOG_SHEET_FAILURE_INVALID: 'Dữ liệu báo lỗi ảnh không hợp lệ.',
    CATALOG_SHEET_PIPELINE_INVALID: 'Danh sách trạng thái Agent 2 không hợp lệ.',
    CATALOG_SHEET_PIPELINE_STATE_INVALID: 'Trạng thái Agent 2 không được Sheet hỗ trợ.',
    CATALOG_SHEET_PIPELINE_TRANSITION_INVALID: 'Sheet đang ở bước khác; cần đồng bộ lại trước khi ghi trạng thái mới.',
    CATALOG_SHEET_PIPELINE_APPROVAL_INVALID: 'Trạng thái duyệt không hợp lệ.',
    CATALOG_SHEET_SELECTION_STALE: 'Dòng Sheet đã thay đổi trong lúc chạy. Chạy lại để đối soát bằng ID ổn định.',
    CATALOG_SHEET_JOB_IDENTITY_CONFLICT: 'Job ID trong Sheet khác với job đã gửi; giữ nguyên để tránh gửi trùng.',
    CATALOG_SHEET_ACTION_INVALID: 'Apps Script chưa có các thao tác A1-04 mới. Cập nhật mã Apps Script và triển khai phiên bản mới.',
    PIPELINE_IDEMPOTENCY_KEY_MISMATCH: 'Khóa chống gửi trùng trong Sheet không khớp SKU và lô.',
    PIPELINE_JOB_ID_CONFLICT: 'Job ID đã gắn với một lần gửi khác; không tạo job trùng.',
    PIPELINE_PRODUCT_JOB_INVALID: 'Dữ liệu sản phẩm gửi vào hàng đợi chưa đầy đủ. Giữ nguyên dòng để thử lại an toàn.',
    PIPELINE_PROVIDER_INVALID: 'Provider phải là Google Flow hoặc Muse.',
    PIPELINE_REFERENCE_IMAGE_REQUIRED: 'Mỗi sản phẩm cần đúng một ảnh tham chiếu đã tải và kiểm tra.',
    PIPELINE_JOB_ID_INVALID: 'Job ID trong Sheet không hợp lệ; cần đồng bộ lại lựa chọn trước khi chạy.',
    IMAGE_URL_INVALID: 'URL ảnh phải là HTTPS công khai và không được chứa thông tin đăng nhập.',
    IMAGE_TOO_LARGE: 'Ảnh tham chiếu lớn hơn 10 MiB.',
    IMAGE_FORMAT_UNSUPPORTED: 'Ảnh phải là PNG, JPEG hoặc WebP.',
    IMAGE_DECODE_FAILED: 'Tệp tải về không giải mã được thành ảnh.',
    IMAGE_DOWNLOAD_FAILED: 'Không tải được ảnh sản phẩm.',
    IMAGE_INVALID: 'Ảnh sản phẩm không hợp lệ. Cập nhật URL ảnh rồi chọn lại dòng.',
    SKU_MISSING: 'Dòng được chọn thiếu SKU.',
    SKU_CONFLICT: 'SKU thiếu hoặc bị trùng trong catalog; cần sửa catalog trước khi chạy.',
    PRODUCT_NOT_READY: 'Dòng được chọn chưa ở trạng thái READY.',
    CATALOG_ITEM_NOT_CURRENT: 'Dòng được chọn không thuộc snapshot catalog mới nhất.',
    IMAGE_UPDATE_REQUIRED: 'Ảnh cần cập nhật trước khi chạy sản phẩm này.',
    A1_PROMPT_REQUIRED: 'Nhập prompt cho Agent 1 trước khi chạy.',
    A1_CANVAS_TAB_REQUIRED: 'Hãy mở Canvas Web trong Chrome và chọn đúng project có sẵn quy trình mẫu trước khi chạy A1-04.',
    A1_CANVAS_BRIDGE_NOT_CONNECTED: 'Không gọi được Canvas Web. Hãy tải lại tab Canvas sau khi cập nhật extension rồi thử lại.',
    A1_CANVAS_AUTOMATION_TIMEOUT: 'Canvas phản hồi quá lâu. Kiểm tra node trên Canvas trước khi chạy lại để tránh tạo trùng.',
    A1_CANVAS_API_NOT_READY: 'Canvas đang tải hoặc chưa mở project xong. Chờ trang sẵn sàng rồi thử lại.',
    A1_CANVAS_NOT_READY: 'Canvas chưa tải xong project hiện tại.',
    A1_CANVAS_BUSY: 'Canvas đang chạy một workflow khác. Đợi chạy xong rồi thử lại.',
    A1_CANVAS_TEMPLATE_REQUIRED: 'Project Canvas đang mở chưa có workflow mẫu. Hãy chuyển sang Project có nhánh nối Ảnh tham chiếu + Prompt → node tạo video → Video kết quả, hoặc thêm/import workflow mẫu trước khi chạy. Prompt của project hiện tại sẽ không bị thay đổi.',
    A1_CANVAS_OUTPUT_REQUIRED: 'Nhánh mẫu Canvas cần nối node tạo video tới node Video kết quả để lưu đầu ra trên Canvas.',
    A1_CANVAS_START_IMAGE_REQUIRED: 'Không tìm thấy node ảnh tham chiếu đầu vào trong nhánh mẫu Canvas.',
    A1_CANVAS_PRODUCT_INVALID: 'Dữ liệu sản phẩm gửi sang Canvas chưa đầy đủ.',
    A1_CANVAS_IMAGE_DATA_INVALID: 'Ảnh sản phẩm gửi sang Canvas không đúng định dạng PNG, JPEG hoặc WebP.',
    A1_CANVAS_JOB_IMAGE_CONFLICT: 'Job này đã gắn với ảnh khác trên Canvas; giữ lại để tránh tạo video trùng.',
    A1_CANVAS_JOB_NEEDS_RECONCILIATION: 'Node video của Job này đã lỗi hoặc không rõ kết quả. Hãy kiểm tra và đối soát trên Canvas trước khi gửi lại để tránh tạo trùng.',
    A1_CANVAS_RUN_NOT_STARTED: 'Canvas đã lưu node nhưng chưa xác nhận bắt đầu chạy. Kiểm tra trạng thái trên Canvas trước khi thử lại.',
    A2_APPROVAL_REQUIRED: 'Cần duyệt video nháp trước khi tải bản 1080p.',
    A2_FLOW_PROVIDER_REQUIRED: 'Bước tải 1080p tự động hiện áp dụng cho Google Flow.',
    A2_FLOW_EXPORT_HANDLE_MISSING: 'Không còn mã Flow gốc của video này. Mở đúng project Canvas và đối chiếu lại trước khi tải.',
    A2_FLOW_PROJECT_TAB_MISMATCH: 'Tab Flow không còn ở đúng project đã tạo video. Mở đúng tab/project rồi đồng bộ lại.',
    A2_FLOW_VIDEO_NOT_READY: 'Video trên Flow chưa sẵn sàng tải; đợi hoàn tất rồi đồng bộ lại.',
    A2_1080_VIDEO_REQUIRED: 'Cần tải và xác minh Flow 1080p trước khi chèn logo.',
    A2_LOGO_NOT_CONFIGURED: 'Chưa cấu hình đường dẫn logo A2_LOGO_PATH trong mcp-server/.env.',
    A2_OUTPUT_DIR_NOT_CONFIGURED: 'Chưa cấu hình thư mục lưu A2_OUTPUT_DIR trong mcp-server/.env.',
    A2_FFMPEG_NOT_CONFIGURED: 'Chưa cấu hình A2_FFMPEG_PATH hoặc cài FFmpeg vào PATH của bridge.',
    A2_TOOL_OR_FILE_NOT_FOUND: 'Không tìm thấy FFmpeg, FFprobe, video hoặc logo. Kiểm tra các đường dẫn A2 trong mcp-server/.env.',
    A2_OUTPUT_RESOLUTION_INVALID: 'Tệp sau xử lý không đạt tối thiểu 1080 pixel; chưa đánh dấu hoàn tất.',
    EXTENSION_BACKGROUND_UNAVAILABLE: 'Không kết nối được extension background để tạo job.',
    DRAGON_IMPORT_INVALID_FILE: 'Không đọc được tệp. Chọn CSV hoặc JSON hợp lệ.',
    DRAGON_IMPORT_EMPTY: 'Tệp không có sản phẩm nào để nhập.',
    DRAGON_IMPORT_EXPECTS_ARRAY: 'JSON phải chứa danh sách trong mảng products, items hoặc data.',
    DRAGON_BRIDGE_TOKEN_REQUIRED: 'Nhập khóa local MCP bridge dùng trong mcp-server/.env.',
    DRAGON_BRIDGE_TOKEN_INVALID: 'Khóa local MCP bridge không khớp với mcp-server/.env.',
    CATALOG_BRIDGE_TOKEN_INVALID: 'Khóa kết nối local MCP bridge không khớp với bridge.',
    DRAGON_LOOPBACK_ACCESS_DENIED: 'Trình duyệt đang chặn quyền truy cập bridge cục bộ. Cho phép loopback cho AI Workflow Studio rồi thử lại.',
    DRAGON_BRIDGE_UNAVAILABLE_DENIED: 'Trình duyệt đang chặn quyền truy cập bridge cục bộ. Cho phép loopback cho AI Workflow Studio rồi thử lại.',
    DRAGON_BRIDGE_UNAVAILABLE_PROMPT: 'Bấm lại nút để cấp quyền truy cập mạng cục bộ cho extension.',
    DRAGON_BRIDGE_UNAVAILABLE_GRANTED: 'Không gọi được bridge dù quyền loopback đã cấp. Kiểm tra http://127.0.0.1:8765/.',
    DRAGON_BRIDGE_UNAVAILABLE_UNKNOWN: 'Không gọi được bridge tại 127.0.0.1:8765. Kiểm tra bridge và quyền loopback.',
    DRAGON_API_NOT_CONFIGURED: 'Chưa cấu hình DRAGON_API_URL trong mcp-server/.env.',
    DRAGON_API_URL_INVALID: 'DRAGON_API_URL phải là URL HTTPS của API catalog Dragon.',
    DRAGON_API_AUTH_CONFIG_INVALID: 'Cấu hình tên header hoặc scheme xác thực Dragon không hợp lệ.',
    DRAGON_API_PAGE_SIZE_INVALID: 'DRAGON_API_PAGE_SIZE phải là số nguyên từ 1 đến 500.',
    DRAGON_API_PAGE_TOO_LARGE: 'Một trang dữ liệu Dragon vượt giới hạn 16 MB; giảm kích thước trang.',
    DRAGON_API_AUTH_REJECTED: 'Dragon API từ chối thông tin xác thực. Kiểm tra token và header trong mcp-server/.env.',
    DRAGON_API_RATE_LIMITED: 'Dragon API đang giới hạn lượt gọi. Đợi một lúc rồi thử lại.',
    DRAGON_API_PRODUCTS_NOT_FOUND: 'API phản hồi JSON nhưng không thấy danh sách sản phẩm. Kiểm tra DRAGON_API_ITEMS_PATH.',
    DRAGON_API_RESPONSE_INVALID_JSON: 'Dragon API không trả JSON hợp lệ.',
    DRAGON_API_EMPTY_CATALOG: 'Dragon API trả về catalog rỗng; dữ liệu đồng bộ trước đó được giữ lại.',
    DRAGON_API_PAGINATION_INVALID: 'Thông tin phân trang từ Dragon API không hợp lệ.',
    DRAGON_API_PAGINATION_NOT_ADVANCING: 'Dragon API lặp lại cùng một trang; đã dừng để tránh ghi dữ liệu trùng.',
    DRAGON_API_PAGE_LIMIT_EXCEEDED: 'Catalog vượt giới hạn số trang an toàn.',
    DRAGON_API_CATALOG_LIMIT_EXCEEDED: 'Catalog Dragon vượt giới hạn bảo vệ 100.000 sản phẩm.',
    DRAGON_API_VARIANT_LIMIT_EXCEEDED: 'Catalog Dragon vượt giới hạn bảo vệ 1.000.000 biến thể.',
    DRAGON_API_TIMEOUT: 'Dragon API không phản hồi trong thời hạn cho phép.',
    DRAGON_API_NETWORK_ERROR: 'Không kết nối được Dragon API từ máy đang chạy bridge.',
    DRAGON_API_SYNC_TIMEOUT: 'Đồng bộ Dragon quá lâu và đã hết thời gian chờ. Dữ liệu cũ vẫn được giữ là snapshot gần nhất.',
    DRAGON_BRIDGE_STREAMING_UNSUPPORTED: 'Bridge đang chạy bản cũ. Cập nhật bridge rồi khởi động lại.',
    DRAGON_BRIDGE_STREAM_UNAVAILABLE: 'Không mở được luồng dữ liệu Dragon từ bridge.',
    DRAGON_BRIDGE_STREAM_INVALID_JSON: 'Bridge gửi dữ liệu Dragon sai định dạng.',
    DRAGON_BRIDGE_STREAM_INVALID_EVENT: 'Bridge gửi một sự kiện Dragon không được hỗ trợ.',
    DRAGON_BRIDGE_STREAM_INCOMPLETE: 'Luồng Dragon bị thiếu dữ liệu; chạy lại để hoàn tất snapshot.',
    DRAGON_BRIDGE_STREAM_INTERRUPTED: 'Luồng Dragon bị ngắt giữa chừng; kiểm tra bridge và mạng rồi thử lại.',
    DRAGON_BRIDGE_RESPONSE_INVALID: 'Bridge trả về catalog Dragon sai nguồn hoặc thiếu mã dòng.',
  };
  const [baseCode, diagnostic] = code.split('|', 2);
  const message = messages[baseCode] || baseCode;
  return diagnostic ? `${message} (Chi tiết: ${diagnostic})` : message;
}

export function SettingsTab() {
  const [settings, setSettingsState] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [isSaved, setIsSaved] = useState(false);
  const [aniBusy, setAniBusy] = useState(false);
  const [aniMessage, setAniMessage] = useState('');
  const [aniSync, setAniSync] = useState<any>(null);
  const [dragonBusy, setDragonBusy] = useState(false);
  const [dragonMessage, setDragonMessage] = useState('');
  const [dragonSync, setDragonSync] = useState<any>(null);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetMessage, setSheetMessage] = useState('');
  const [agent1Busy, setAgent1Busy] = useState(false);
  const [agent1Message, setAgent1Message] = useState('');
  const [a2Busy, setA2Busy] = useState(false);
  const [a2Message, setA2Message] = useState('');
  const [a2Runs, setA2Runs] = useState<PipelineRun[]>([]);

  useEffect(() => {
    loadSettings();
    void pipelineRunStore.list({ limit: 100 }).then(setA2Runs).catch(error => console.warn('[Agent 2] local pipeline read failed', error));
    void db.catalog_products.where('sourceKey').equals('dragonnail.com').and(row => row.inLatestSync).toArray().then(rows => {
      if (!rows.length) return;
      setDragonSync({
        fetched: rows.length,
        eligible: rows.filter(row => row.selectionEligible).length,
        missingSku: rows.filter(row => row.skuMatchStatus === 'missing').length,
        duplicateSku: rows.filter(row => row.skuMatchStatus === 'duplicate').length,
      });
      setDragonMessage(`Đã nạp ${rows.length.toLocaleString()} biến thể Dragon trong catalog cục bộ.`);
    }).catch(error => console.warn('[Dragon catalog] local snapshot read failed', error));
  }, []);

  const loadSettings = async () => {
    const s = await getSettings();
    setSettingsState(s);
  };

  const handleSave = async () => {
    await saveSettings(settings);
    setLanguage(settings.language);
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2000);
  };

  const runAniAction = async (action: 'ANINAIL_SHOPIFY_TEST' | 'ANINAIL_SHOPIFY_SYNC') => {
    setAniBusy(true);
    setAniMessage(action === 'ANINAIL_SHOPIFY_TEST' ? 'Đang kiểm tra kết nối Shopify…' : 'Đang đọc và chuẩn hóa catalog Ani…');
    try {
      const token = settings.aninailBridge?.token?.trim() || '';
      // Start fetch synchronously from this button's user gesture, before any
      // awaited storage operation, so Chromium can grant loopback access.
      if (action === 'ANINAIL_SHOPIFY_TEST') {
        const request = testAniNailConnection(token);
        await saveSettings(settings);
        const result = await request;
        setAniMessage(`Kết nối được ${result.shopName} (${result.storeDomain}); quyền đọc sản phẩm hoạt động.`);
      } else {
        const request = syncAniNailCatalog(token, count => {
          setAniMessage(`Đang đồng bộ catalog Ani… đã xử lý ${count.toLocaleString()} biến thể.`);
        });
        await saveSettings(settings);
        const result = await request;
        setAniSync(result);
        setAniMessage(`Đã đọc ${result.fetched.toLocaleString()} biến thể từ ${result.shopName}, gom thành ${result.products.toLocaleString()} sản phẩm. Khi ghi Sheet, mỗi URL sản phẩm chỉ có một dòng đại diện.`);
      }
    } catch (error: any) {
      setAniMessage(`Chưa hoàn tất: ${aniErrorMessage(String(error?.message || error).replace(/^Error: /, ''))}`);
    } finally {
      setAniBusy(false);
    }
  };

  const runDragonApiAction = async (action: 'test' | 'sync') => {
    setDragonBusy(true);
    setDragonMessage(action === 'test' ? 'Đang kiểm tra Dragon API…' : 'Đang đọc và chuẩn hóa catalog Dragon API…');
    try {
      const token = settings.aninailBridge?.token?.trim() || '';
      if (action === 'test') {
        const request = testDragonCatalogConnection(token);
        await saveSettings(settings);
        const result = await request;
        setDragonMessage(`Dragon API kết nối được (${result.endpointHost}); đọc được ${result.productsOnPage.toLocaleString()} sản phẩm / ${result.variantsOnPage.toLocaleString()} biến thể ở trang đầu.`);
      } else {
        const request = syncDragonCatalog(token, count => {
          setDragonMessage(`Đang đồng bộ Dragon API… đã xử lý ${count.toLocaleString()} biến thể.`);
        });
        await saveSettings(settings);
        const result = await request;
        setDragonSync(result);
        setDragonMessage(`Đã đọc ${result.fetched.toLocaleString()} biến thể từ Dragon API, gom thành ${result.products.toLocaleString()} sản phẩm.`);
      }
    } catch (error: any) {
      setDragonMessage(`Chưa hoàn tất: ${aniErrorMessage(String(error?.message || error).replace(/^Error: /, ''))}`);
    } finally {
      setDragonBusy(false);
    }
  };

  const handleDragonImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setDragonBusy(true);
    setDragonMessage(`Đang đọc ${file.name}…`);
    try {
      const result = await importDragonCatalog(file);
      setDragonSync(result);
      setDragonMessage(`Đã nạp ${result.fetched.toLocaleString()} biến thể Dragon vào catalog cục bộ.`);
    } catch (error: any) {
      setDragonMessage(`Chưa hoàn tất: ${aniErrorMessage(String(error?.message || error).replace(/^Error: /, ''))}`);
    } finally {
      setDragonBusy(false);
    }
  };

  const runSheetAction = async (source: 'aninail.com' | 'dragonnail.com' | 'test') => {
    setSheetBusy(true);
    setSheetMessage(source === 'test' ? 'Đang kiểm tra Google Sheet…' : `Đang ghi ${source} vào Sheet vận hành…`);
    try {
      const token = settings.aninailBridge?.token?.trim() || '';
      if (source === 'test') {
        const request = testGoogleSheetBridge(token);
        await saveSettings(settings);
        const result = await request;
        setSheetMessage(`Đã kết nối Sheet “${result.spreadsheetTitle}” · tab ${result.sheetName}.`);
      } else {
        // Make the first loopback fetch in the click path so Chromium can grant Local Network Access.
        const connectionRequest = testGoogleSheetBridge(token);
        await saveSettings(settings);
        await connectionRequest;
        const result = await syncCatalogToGoogleSheet(source, token, (done, total) => {
          setSheetMessage(`Đang ghi ${source} vào Sheet vận hành… ${done.toLocaleString()}/${total.toLocaleString()} sản phẩm.`);
        });
        setSheetMessage(result.unchanged
          ? 'Catalog này đã được ghi trước đó; bỏ qua lần ghi lặp. Để cập nhật sản phẩm mới, bấm “Đồng bộ catalog Ani” trước.'
          : `Đã ghi Sheet: ${result.inserted.toLocaleString()} mới · ${result.updated.toLocaleString()} cập nhật · ${result.retained.toLocaleString()} dòng cũ được giữ.`);
      }
    } catch (error: any) {
      setSheetMessage(`Chưa hoàn tất: ${aniErrorMessage(String(error?.message || error).replace(/^Error: /, ''))}`);
    } finally {
      setSheetBusy(false);
    }
  };

  const runAgent1Selection = async () => {
    setAgent1Busy(true);
    setAgent1Message('Đang kiểm tra Sheet và lấy các dòng đã chọn…');
    try {
      const token = settings.aninailBridge?.token?.trim() || '';
      const connectionRequest = testGoogleSheetBridge(token);
      await saveSettings(settings);
      await connectionRequest;
      const config = settings.agent1 || DEFAULT_SETTINGS.agent1!;
      const result = await runSelectedCatalogProducts(token, config, message => setAgent1Message(message));
      const parts = [`Đã tạo và chạy trên Canvas ${result.queued}/${result.selected} quy trình.`];
      if (result.imageFailed) parts.push(`Ảnh lỗi ${result.imageFailed}`);
      if (result.pendingRetry) parts.push(`Cần chạy lại/đối soát ${result.pendingRetry}`);
      if (result.rejected) parts.push(`Bị bỏ qua ${result.rejected}`);
      if (result.remaining) parts.push(`Còn ${result.remaining} dòng được chọn; chạy lại để lấy lô tiếp theo`);
      if (result.lastError) parts.push(`Chi tiết lỗi: ${result.lastError}`);
      if (!result.selected && !result.rejected) parts.push('Không có dòng hợp lệ đang được tick trong Sheet.');
      setAgent1Message(parts.join(' · '));
    } catch (error: any) {
      setAgent1Message(`Chưa hoàn tất: ${aniErrorMessage(String(error?.message || error).replace(/^Error: /, ''))}`);
    } finally {
      setAgent1Busy(false);
    }
  };

  const refreshA2Local = async () => setA2Runs(await pipelineRunStore.list({ limit: 100 }));

  const runA2Sync = async () => {
    setA2Busy(true); setA2Message('Đang đối chiếu nhánh video trên Canvas và đồng bộ trạng thái…');
    try {
      const token = settings.aninailBridge?.token?.trim() || '';
      const connectionRequest = testGoogleSheetBridge(token);
      await saveSettings(settings);
      await connectionRequest;
      const result = await syncA2RunsToSheet(token);
      setA2Runs(result.runs);
      setA2Message(`Đã đối chiếu ${result.checked} nhánh Canvas · ${result.review} video chờ duyệt · ${result.running} đang chạy · cập nhật ${result.sheetUpdated} dòng Sheet.`);
    } catch (error: any) {
      await refreshA2Local().catch(() => {});
      setA2Message(`Chưa hoàn tất: ${aniErrorMessage(String(error?.message || error).replace(/^Error: /, ''))}`);
    } finally { setA2Busy(false); }
  };

  const runA2Decision = async (runId: string, decision: 'approve' | 'reject') => {
    setA2Busy(true); setA2Message(decision === 'approve' ? 'Đang ghi duyệt…' : 'Đang ghi từ chối…');
    try {
      const token = settings.aninailBridge?.token?.trim() || '';
      const connectionRequest = testGoogleSheetBridge(token);
      await saveSettings(settings);
      await connectionRequest;
      await decideA2Run(token, runId, decision);
      await refreshA2Local();
      setA2Message(decision === 'approve' ? 'Đã duyệt video nháp. Bước tiếp theo là tải Flow 1080p.' : 'Đã đánh dấu không duyệt; sản phẩm này đã được đóng trong pipeline.');
    } catch (error: any) {
      await refreshA2Local().catch(() => {});
      setA2Message(`Chưa hoàn tất: ${aniErrorMessage(String(error?.message || error).replace(/^Error: /, ''))}`);
    } finally { setA2Busy(false); }
  };

  const runA2Export = async (runId: string) => {
    setA2Busy(true); setA2Message('Đang yêu cầu Flow xuất bản 1080p đã duyệt…');
    try {
      const token = settings.aninailBridge?.token?.trim() || '';
      const connectionRequest = testGoogleSheetBridge(token);
      await saveSettings(settings);
      await connectionRequest;
      const result = await exportApprovedFlow1080(token, runId);
      await refreshA2Local();
      setA2Message(`Đã tải và xác minh Flow 1080p (${result.receipt.bytes.toLocaleString()} byte): ${result.receipt.filename}`);
    } catch (error: any) {
      await refreshA2Local().catch(() => {});
      setA2Message(`Chưa hoàn tất: ${aniErrorMessage(String(error?.message || error).replace(/^Error: /, ''))}`);
    } finally { setA2Busy(false); }
  };

  const runA2Logo = async (runId: string) => {
    setA2Busy(true); setA2Message('Đang chèn logo và xác minh tệp đầu ra…');
    try {
      const token = settings.aninailBridge?.token?.trim() || '';
      const connectionRequest = testGoogleSheetBridge(token);
      await saveSettings(settings);
      await connectionRequest;
      const run = await addLogoAndFinalize(token, runId);
      await refreshA2Local();
      setA2Message(`Hoàn tất ${run.sku}: ${run.finalPath}`);
    } catch (error: any) {
      await refreshA2Local().catch(() => {});
      setA2Message(`Chưa hoàn tất: ${aniErrorMessage(String(error?.message || error).replace(/^Error: /, ''))}`);
    } finally { setA2Busy(false); }
  };

  const handleExportBackup = async () => {
    const backupSettings = { ...settings };
    delete backupSettings.aninailBridge;
    const backup = {
      version: 1,
      timestamp: Date.now(),
      settings: backupSettings,
      prompts: await db.prompts.toArray(),
      workflows: await db.workflows.toArray(),
      templates: await db.templates.toArray(),
      history: await db.history.toArray(),
    };

    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai_workflow_studio_backup_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const data = JSON.parse(String(event.target?.result || ''));
        if (data.prompts) await db.prompts.bulkPut(data.prompts);
        if (data.workflows) await db.workflows.bulkPut(data.workflows);
        if (data.templates) await db.templates.bulkPut(data.templates);
        if (data.settings) await saveSettings(data.settings);
        alert('Backup successfully restored!');
        loadSettings();
      } catch (err: any) {
        alert(`Failed to restore backup: ${err.message}`);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h2 style={{ fontSize: 13, fontWeight: 600 }}>Preferences & System Settings</h2>

      {/* General Settings */}
      <div style={{ background: '#1e293b', padding: 10, borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 style={{ fontSize: 12, fontWeight: 600, color: '#94a3b8' }}>General & Display</h3>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div>
            <label style={{ fontSize: 11, color: '#94a3b8' }}>Language (Ngôn ngữ)</label>
            <select
              value={settings.language}
              onChange={(e) => setSettingsState({ ...settings, language: e.target.value as any })}
            >
              <option value="vi">Tiếng Việt</option>
              <option value="en">English</option>
            </select>
          </div>

          <div>
            <label style={{ fontSize: 11, color: '#94a3b8' }}>Theme</label>
            <select
              value={settings.theme}
              onChange={(e) => setSettingsState({ ...settings, theme: e.target.value as any })}
            >
              <option value="dark">Dark Theme</option>
              <option value="light">Light Theme</option>
            </select>
          </div>
        </div>
      </div>

      {/* Queue & Performance Settings */}
      <div style={{ background: '#1e293b', padding: 10, borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 style={{ fontSize: 12, fontWeight: 600, color: '#94a3b8' }}>Queue & Rate Limiting</h3>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div>
            <label style={{ fontSize: 11, color: '#94a3b8' }}>Concurrency Limit</label>
            <input
              type="number"
              min="1"
              max="5"
              value={settings.concurrency}
              onChange={(e) => setSettingsState({ ...settings, concurrency: Number(e.target.value) })}
            />
          </div>

          <div>
            <label style={{ fontSize: 11, color: '#94a3b8' }}>Pacing Delay (ms)</label>
            <input
              type="number"
              min="500"
              step="500"
              value={settings.delayBetweenMs}
              onChange={(e) => setSettingsState({ ...settings, delayBetweenMs: Number(e.target.value) })}
            />
          </div>
        </div>
      </div>

      {/* API Keys Configuration */}
      <div style={{ background: '#1e293b', padding: 10, borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 style={{ fontSize: 12, fontWeight: 600, color: '#94a3b8' }}>API Keys (Optional Direct Access)</h3>
        <p style={{ fontSize: 10, color: '#64748b', margin: 0 }}>
          Leave empty to use active logged-in browser tabs.
        </p>

        <div>
          <label style={{ fontSize: 11, color: '#94a3b8' }}>OpenAI API Key (ChatGPT / DALL-E)</label>
          <input
            type="password"
            placeholder="sk-..."
            value={settings.apiKeys?.openai || ''}
            onChange={(e) =>
              setSettingsState({
                ...settings,
                apiKeys: { ...settings.apiKeys, openai: e.target.value },
              })
            }
          />
        </div>

        <div>
          <label style={{ fontSize: 11, color: '#94a3b8' }}>Google Gemini API Key (AI Studio)</label>
          <input
            type="password"
            placeholder="AIzaSy..."
            value={settings.apiKeys?.gemini || ''}
            onChange={(e) =>
              setSettingsState({
                ...settings,
                apiKeys: { ...settings.apiKeys, gemini: e.target.value },
              })
            }
          />
        </div>
      </div>

      {/* Agent 1 / A1-02 Ani Nail Shopify Catalog */}
      <div style={{ background: '#17251e', padding: 10, borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8, border: '1px solid #28543a' }}>
        <h3 style={{ fontSize: 12, fontWeight: 600, color: '#a7f3c0', margin: 0 }}><Database size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />Agent 1 · A1-02 Ani Nail catalog</h3>
        <p style={{ fontSize: 10, color: '#a8b7ad', margin: 0, lineHeight: 1.5 }}>
          Chỉ cấp <code>read_products</code>. Client Secret phải nằm trong <code>mcp-server/.env</code> trên máy này; không nhập Secret vào extension, Canvas, GitHub hoặc file backup.
        </p>
        <div>
          <label style={{ fontSize: 11, color: '#a8b7ad' }}>Khóa kết nối local MCP bridge</label>
          <input type="password" autoComplete="new-password" spellCheck={false} placeholder="Nhập cùng khóa ANINAIL_BRIDGE_TOKEN trong mcp-server/.env" value={settings.aninailBridge?.token || ''} onChange={e => setSettingsState({ ...settings, aninailBridge: { token: e.target.value } })} />
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-secondary" disabled={aniBusy} onClick={() => void runAniAction('ANINAIL_SHOPIFY_TEST')}><CheckCircle2 size={13} /> Kiểm tra API</button>
          <button className="btn btn-primary" disabled={aniBusy} onClick={() => void runAniAction('ANINAIL_SHOPIFY_SYNC')}><RefreshCw size={13} /> Đồng bộ catalog Ani</button>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" disabled={sheetBusy} onClick={() => void runSheetAction('test')}><CheckCircle2 size={13} /> Kiểm tra Google Sheet</button>
          <button className="btn btn-primary" disabled={sheetBusy} onClick={() => void runSheetAction('aninail.com')}><Upload size={13} /> Ghi catalog Ani vào Sheet</button>
        </div>
        <p style={{ fontSize: 10, color: '#a8b7ad', margin: 0, lineHeight: 1.5 }}>Yêu cầu được gửi trực tiếp khi bạn bấm nút. Nếu trình duyệt hỏi quyền truy cập mạng cục bộ/loopback, chọn Cho phép.</p>
        {aniBusy && <p style={{ fontSize: 10, color: '#d6e7d9', margin: 0 }}>{aniMessage}</p>}
        {!aniBusy && aniMessage && <p role="status" style={{ fontSize: 10, color: aniMessage.startsWith('Chưa') ? '#fca5a5' : '#a7f3c0', margin: 0, lineHeight: 1.5 }}>{aniMessage}</p>}
        {aniSync && <div style={{ fontSize: 10, color: '#d6e7d9', lineHeight: 1.6 }}>
          <div>Đủ điều kiện chọn: {aniSync.eligible} · SKU thiếu: {aniSync.missingSku} · SKU trùng cần rà soát: {aniSync.duplicateSku}</div>
          {aniSync.sample?.slice(0, 5).map((item: any, index: number) => <div key={`${item.sku}-${index}`}>• {item.title}{item.variantTitle ? ` / ${item.variantTitle}` : ''} — {item.sku || 'thiếu SKU'} ({item.skuMatchStatus})</div>)}
        </div>}
        {sheetMessage && <p role="status" style={{ fontSize: 10, color: sheetMessage.startsWith('Chưa') ? '#fca5a5' : '#a7f3c0', margin: 0, lineHeight: 1.5 }}>{sheetMessage}</p>}
        <p style={{ fontSize: 9, color: '#94a3b8', margin: 0, lineHeight: 1.4 }}>“Ghi vào Sheet” dùng snapshot đã lưu cục bộ, không đọc Shopify lần nữa; gom theo URL sản phẩm (bỏ query/tracking), nên mọi SKU và kiểu dáng của cùng sản phẩm chỉ ghi một dòng với SKU/ảnh đại diện. Apps Script cũng kiểm tra lại khóa sản phẩm trước khi commit.</p>
      </div>

      {/* Agent 1 / A1-04 clone the matching Canvas branch for checked products and run them there */}
      <div style={{ background: '#17251e', padding: 10, borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8, border: '1px solid #28543a' }}>
        <h3 style={{ fontSize: 12, fontWeight: 600, color: '#a7f3c0', margin: 0 }}><Play size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />Agent 1 · A1-04 Chọn sản phẩm và tạo video</h3>
        <p style={{ fontSize: 10, color: '#a8b7ad', margin: 0, lineHeight: 1.5 }}>Mỗi dòng được tick sẽ tạo một bản sao nhánh node phù hợp trong project Canvas đang mở. Agent chỉ thay ảnh ở node đầu, giữ nguyên prompt và kết nối, rồi bấm Run một lần cho các nhánh mới. Flow/Muse và node Video kết quả chạy ngay trong Canvas; workflow mẫu gốc được giữ nguyên. Retry dùng lại Job ID để tránh tạo bản sao.</p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <label style={{ fontSize: 11, color: '#a8b7ad' }}>Provider
            <select value={settings.agent1?.provider || 'flow'} onChange={e => setSettingsState({ ...settings, agent1: { ...(settings.agent1 || DEFAULT_SETTINGS.agent1!), provider: e.target.value as 'flow' | 'muse' } })}>
              <option value="flow">Google Flow</option><option value="muse">Muse · Spark 1.3</option>
            </select>
          </label>
          <label style={{ fontSize: 11, color: '#a8b7ad' }}>Aspect ratio
            <select value={settings.agent1?.ratio || '9:16'} onChange={e => setSettingsState({ ...settings, agent1: { ...(settings.agent1 || DEFAULT_SETTINGS.agent1!), ratio: e.target.value } })}>
              <option value="9:16">9:16</option><option value="16:9">16:9</option><option value="1:1">1:1</option>
            </select>
          </label>
        </div>
        <label style={{ fontSize: 11, color: '#a8b7ad' }}>Prompt version
          <input value={settings.agent1?.promptVersion || ''} onChange={e => setSettingsState({ ...settings, agent1: { ...(settings.agent1 || DEFAULT_SETTINGS.agent1!), promptVersion: e.target.value } })} placeholder="a1-product-video-v1" />
        </label>
        <p style={{ fontSize: 10, color: '#a8b7ad', margin: 0, lineHeight: 1.5 }}>Prompt nodes trong nhánh Canvas mẫu được giữ nguyên. Hãy sửa prompt trực tiếp trên Canvas nếu muốn đổi nội dung tạo video.</p>
        <button className="btn btn-primary" disabled={agent1Busy} onClick={() => void runAgent1Selection()}><Play size={13} /> {agent1Busy ? 'Đang chạy Agent 1…' : 'Chạy các dòng được chọn'}</button>
        {agent1Message && <p role="status" style={{ fontSize: 10, color: agent1Message.startsWith('Chưa') ? '#fca5a5' : '#a7f3c0', margin: 0, lineHeight: 1.5 }}>{agent1Message}</p>}
        <p style={{ fontSize: 9, color: '#94a3b8', margin: 0, lineHeight: 1.4 }}>Tối đa 25 sản phẩm mỗi lượt. Sau khi cập nhật Apps Script, triển khai một phiên bản Web App mới và khởi động lại local bridge.</p>
      </div>

      {/* Agent 2 / approval, Flow 1080p download, logo processing and final Sheet state */}
      <div style={{ background: '#17251e', padding: 10, borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8, border: '1px solid #28543a' }}>
        <h3 style={{ fontSize: 12, fontWeight: 600, color: '#a7f3c0', margin: 0 }}><CheckCircle2 size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />Agent 2 · Duyệt, tải 1080p và hoàn tất</h3>
        <p style={{ fontSize: 10, color: '#a8b7ad', margin: 0, lineHeight: 1.5 }}>Chỉ video đã duyệt mới được xuất Flow 1080p. Sau khi kiểm tra tệp tải, Agent 2 dùng FFmpeg đã cấu hình để chèn logo, lưu theo ngày/SKU và ghi kết quả về Sheet. Mỗi bước có trạng thái bền để bấm đồng bộ lại mà không tạo job video mới.</p>
        <button className="btn btn-secondary" disabled={a2Busy} onClick={() => void runA2Sync()}><RefreshCw size={13} /> Đồng bộ trạng thái Canvas / Sheet</button>
        {a2Message && <p role="status" style={{ fontSize: 10, color: a2Message.startsWith('Chưa') ? '#fca5a5' : '#a7f3c0', margin: 0, lineHeight: 1.5 }}>{a2Message}</p>}
        {!a2Runs.length && <p style={{ fontSize: 10, color: '#94a3b8', margin: 0 }}>Chưa có job A1 trong sổ chạy cục bộ. Chạy A1-04 rồi bấm đồng bộ để đọc trạng thái Canvas.</p>}
        {a2Runs.slice(0, 30).map(run => {
          const canReview = run.state === 'REVIEW';
          const canExport = run.provider === 'flow' && (run.state === 'APPROVED' || (run.state === 'RETRYABLE_ERROR' && run.resumeState === 'WAITING_1080'));
          const canLogo = run.state === 'DOWNLOADED_1080' || (run.state === 'RETRYABLE_ERROR' && run.resumeState === 'LOGO_PROCESSING');
          return <div key={run.id} style={{ border: '1px solid #334155', borderRadius: 6, padding: 8, display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ fontSize: 10, color: '#e2e8f0', fontWeight: 600 }}>{run.sku} · {run.provider === 'muse' ? 'Muse' : 'Flow'} · {PIPELINE_STATE_LABELS[run.state]}</div>
            {run.videoDraftUrl && <a href={run.videoDraftUrl} target="_blank" rel="noreferrer" style={{ fontSize: 9, color: '#93c5fd', overflowWrap: 'anywhere' }}>Mở video nháp để duyệt</a>}
            {run.lastError && <div style={{ fontSize: 9, color: '#fca5a5', overflowWrap: 'anywhere' }}>{run.lastError.code}: {run.lastError.message}</div>}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {canReview && <>
                <button className="btn btn-primary" disabled={a2Busy} onClick={() => void runA2Decision(run.id, 'approve')}><CheckCircle2 size={12} /> Duyệt</button>
                <button className="btn btn-secondary" disabled={a2Busy} onClick={() => void runA2Decision(run.id, 'reject')}><Shield size={12} /> Không duyệt</button>
              </>}
              {canExport && <button className="btn btn-primary" disabled={a2Busy} onClick={() => void runA2Export(run.id)}><Download size={12} /> Tải Flow 1080p</button>}
              {canLogo && <button className="btn btn-primary" disabled={a2Busy} onClick={() => void runA2Logo(run.id)}><Upload size={12} /> Chèn logo và hoàn tất</button>}
            </div>
            {run.provider === 'muse' && run.state === 'APPROVED' && <div style={{ fontSize: 9, color: '#fcd34d' }}>Muse đã duyệt. Xuất 1080p cho Muse chưa được tự động hóa trong luồng này; không bấm nút Flow.</div>}
          </div>;
        })}
        <p style={{ fontSize: 9, color: '#94a3b8', margin: 0, lineHeight: 1.4 }}>Để chạy bước logo, bridge cần <code>A2_FFMPEG_PATH</code>, <code>A2_FFPROBE_PATH</code>, <code>A2_LOGO_PATH</code>, <code>A2_OUTPUT_DIR</code> và nếu thư mục tải khác mặc định thì <code>A2_DOWNLOAD_DIR</code> trong <code>mcp-server/.env</code>. Chưa cấu hình thì video 1080p vẫn được giữ nguyên, chưa đánh dấu hoàn tất.</p>
      </div>

      {/* Agent 1 / A1-01 Dragon Catalog */}
      <div style={{ background: '#17251e', padding: 10, borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8, border: '1px solid #28543a' }}>
        <h3 style={{ fontSize: 12, fontWeight: 600, color: '#a7f3c0', margin: 0 }}><Database size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />Agent 1 · A1-01 Dragon catalog</h3>
        <p style={{ fontSize: 10, color: '#a8b7ad', margin: 0, lineHeight: 1.5 }}>
          Kết nối Dragon bằng REST/JSON GET. URL, token và phân trang chỉ lưu trong <code>mcp-server/.env</code> trên máy chạy bridge; không nhập API secret vào extension, Canvas, GitHub hay file backup. Cần URL/API contract của Dragon trước khi kiểm thử thật.
        </p>
        <div>
          <label style={{ fontSize: 11, color: '#a8b7ad' }}>Khóa kết nối local MCP bridge (dùng chung với Ani)</label>
          <input type="password" autoComplete="new-password" spellCheck={false} placeholder="Nhập cùng khóa ANINAIL_BRIDGE_TOKEN trong mcp-server/.env" value={settings.aninailBridge?.token || ''} onChange={e => setSettingsState({ ...settings, aninailBridge: { token: e.target.value } })} />
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" disabled={dragonBusy} onClick={() => void runDragonApiAction('test')}><CheckCircle2 size={13} /> Kiểm tra API Dragon</button>
          <button className="btn btn-primary" disabled={dragonBusy} onClick={() => void runDragonApiAction('sync')}><RefreshCw size={13} /> Đồng bộ API Dragon</button>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <label className="btn btn-secondary" style={{ cursor: dragonBusy ? 'wait' : 'pointer', opacity: dragonBusy ? 0.6 : 1 }}>
            <Upload size={13} /> Nhập catalog Dragon (.csv/.json)
            <input type="file" accept=".csv,.json,text/csv,application/json" onChange={handleDragonImport} disabled={dragonBusy} style={{ display: 'none' }} />
          </label>
          <button className="btn btn-primary" disabled={sheetBusy || !dragonSync} onClick={() => void runSheetAction('dragonnail.com')}><Upload size={13} /> Ghi Dragon vào Sheet</button>
        </div>
        {dragonBusy && <p style={{ fontSize: 10, color: '#d6e7d9', margin: 0 }}>{dragonMessage}</p>}
        {!dragonBusy && dragonMessage && <p role="status" style={{ fontSize: 10, color: dragonMessage.startsWith('Chưa') ? '#fca5a5' : '#a7f3c0', margin: 0, lineHeight: 1.5 }}>{dragonMessage}</p>}
        {dragonSync && <p style={{ fontSize: 10, color: '#d6e7d9', margin: 0 }}>Đủ điều kiện chọn: {dragonSync.eligible.toLocaleString()} · SKU thiếu: {dragonSync.missingSku.toLocaleString()} · SKU trùng: {dragonSync.duplicateSku.toLocaleString()}</p>}
        <p style={{ fontSize: 9, color: '#94a3b8', margin: 0, lineHeight: 1.4 }}>API config: <code>DRAGON_API_URL</code>, <code>DRAGON_API_TOKEN</code>, header/scheme và page/limit trong <code>mcp-server/.env</code>. Mặc định đọc danh sách JSON ở products/items/results/data; vẫn có thể nhập CSV/JSON nếu API chưa sẵn sàng. Cấu hình ở docs/A1-01-DRAGON-SETUP.md.</p>
      </div>

      {/* Backup & Restore */}
      <div style={{ background: '#1e293b', padding: 10, borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 style={{ fontSize: 12, fontWeight: 600, color: '#94a3b8' }}>Data Backup & Migration</h3>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-secondary" style={{ flex: 1 }} onClick={handleExportBackup}>
            <Download size={13} /> Export Backup
          </button>
          <label className="btn btn-secondary" style={{ flex: 1, cursor: 'pointer' }}>
            <Upload size={13} /> Restore
            <input type="file" accept=".json" onChange={handleImportBackup} style={{ display: 'none' }} />
          </label>
        </div>
      </div>

      {/* Save Button */}
      <button className="btn btn-primary" onClick={handleSave}>
        <Save size={14} /> {isSaved ? 'Settings Saved!' : 'Save Settings'}
      </button>
    </div>
  );
}
