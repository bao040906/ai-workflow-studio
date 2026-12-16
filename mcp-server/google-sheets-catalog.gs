/**
 * AI Workflow Studio Google Sheets catalog writer (A1-03; Ani A1-02 + Dragon A1-01).
 * Deploy as a Google Apps Script Web App. The API token is stored in Script Properties.
 */
const STAGE_TAB = '__A1_Catalog_Staging';
const HEADER_ROW = 4;
const FIRST_DATA_ROW = 5;
const MIN_SYNC_TOKEN_LENGTH = 32;
const MAX_SYNC_CHUNKS = 2000;
const FINALIZE_BATCH_SIZE = 2000;
const BASE_HEADERS = [
  'Chọn', 'Nguồn', 'SKU', 'Product key', 'Tên sản phẩm', 'URL sản phẩm', 'URL ảnh gốc', 'Hash ảnh',
  'Batch ID', 'Job ID', 'Idempotency key', 'Trạng thái', 'Trạng thái duyệt', 'Video nháp URL',
  'Tệp 1080p', 'Thư mục đầu ra', 'Tệp cuối (path)', 'Error code', 'Error stage', 'Error details',
  'Cập nhật lúc', 'Prompt version',
];
const EXTRA_HEADERS = ['Catalog item ID', 'SKU match', 'Đồng bộ mới nhất'];
const PIPELINE_SHEET_STATUS = {
  SELECTED: 'Đã chọn', QUEUED: 'Đang xếp hàng', GENERATING: 'Đang tạo video',
  REVIEW: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Không duyệt',
  WAITING_1080: 'Chờ tải 1080p', DOWNLOADED_1080: 'Đã tải 1080p',
  LOGO_PROCESSING: 'Đang chèn logo', LOGO_DONE: 'Đã chèn logo', FINAL: 'Hoàn tất',
  RETRYABLE_ERROR: 'Lỗi - có thể thử lại', RECONCILIATION_REQUIRED: 'Cần đối soát',
  IMAGE_UPDATE_REQUIRED: 'Cần cập nhật ảnh',
};
const PIPELINE_TRANSITIONS = {
  SELECTED: ['QUEUED', 'GENERATING', 'REVIEW', 'RETRYABLE_ERROR', 'RECONCILIATION_REQUIRED', 'IMAGE_UPDATE_REQUIRED'],
  QUEUED: ['GENERATING', 'REVIEW', 'RETRYABLE_ERROR', 'RECONCILIATION_REQUIRED'],
  GENERATING: ['REVIEW', 'RETRYABLE_ERROR', 'RECONCILIATION_REQUIRED'],
  REVIEW: ['APPROVED', 'REJECTED', 'QUEUED', 'IMAGE_UPDATE_REQUIRED'],
  APPROVED: ['WAITING_1080', 'RETRYABLE_ERROR', 'RECONCILIATION_REQUIRED'],
  WAITING_1080: ['DOWNLOADED_1080', 'RETRYABLE_ERROR', 'RECONCILIATION_REQUIRED'],
  DOWNLOADED_1080: ['LOGO_PROCESSING', 'RETRYABLE_ERROR'],
  LOGO_PROCESSING: ['LOGO_DONE', 'RETRYABLE_ERROR', 'RECONCILIATION_REQUIRED'],
  LOGO_DONE: ['FINAL', 'RETRYABLE_ERROR'],
  RETRYABLE_ERROR: ['WAITING_1080', 'LOGO_PROCESSING', 'LOGO_DONE', 'FINAL', 'RECONCILIATION_REQUIRED'],
  RECONCILIATION_REQUIRED: ['REVIEW', 'WAITING_1080', 'DOWNLOADED_1080', 'LOGO_PROCESSING', 'LOGO_DONE', 'FINAL'],
};
const STAGE_HEADERS = [
  'catalogItemId', 'sourceKey', 'sourceProductId', 'sourceVariantId', 'title', 'variantTitle', 'sku',
  'productKey', 'productUrl', 'imageUrl', 'imageAlt', 'vendor', 'productType', 'status',
  'availableForSale', 'price', 'currencyCode', 'skuMatchStatus', 'selectionEligible', 'syncedAt',
  'commitRow',
];

const INTERNAL_TO_SHEET_STATUS = {
  SCANNED: 'Mới quét',
  READY: 'Sẵn sàng',
  SELECTED: 'Đã chọn',
  QUEUED: 'Đang xếp hàng',
  RUNNING: 'Đang',
  IMAGE_UPDATE_REQUIRED: 'Mới quét',
};
const SHEET_TO_INTERNAL_STATUS = {
  'MỚI QUÉT': 'SCANNED',
  'SẴN SÀNG': 'READY',
  'ĐÃ CHỌN': 'SELECTED',
  'ĐANG XẾP HÀNG': 'QUEUED',
  'ĐANG': 'RUNNING',
};

function internalCatalogStatus(value) {
  const status = String(value || '').trim().toLocaleUpperCase('vi-VN');
  return SHEET_TO_INTERNAL_STATUS[status] || status;
}

function sheetCatalogStatus(value) {
  const status = internalCatalogStatus(value);
  return INTERNAL_TO_SHEET_STATUS[status] || String(value || '').trim();
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  let body = {};
  let requestId = '';
  try {
    requestId = Utilities.getUuid();
    body = JSON.parse(e && e.postData && e.postData.contents || '{}');
    const props = PropertiesService.getScriptProperties();
    const expected = props.getProperty('A1_SYNC_TOKEN') || '';
    if (expected.length < MIN_SYNC_TOKEN_LENGTH) return json({ success: false, errorCode: 'CATALOG_SHEET_TOKEN_NOT_CONFIGURED' });
    if (!safeEqual(String(body.token || ''), expected)) return json({ success: false, errorCode: 'CATALOG_SHEET_TOKEN_INVALID' });
    const spreadsheetId = props.getProperty('A1_SHEET_ID') || '';
    const sheetName = props.getProperty('A1_SHEET_NAME') || 'Sheet vận hành';
    if (!spreadsheetId) return json({ success: false, errorCode: 'CATALOG_SHEET_ID_NOT_CONFIGURED' });
    if (!['test', 'stage', 'finalize', 'selected', 'ack', 'fail', 'pipeline'].includes(String(body.action || ''))) return json({ success: false, errorCode: 'CATALOG_SHEET_ACTION_INVALID' });
    if (body.action === 'test') {
      const ss = SpreadsheetApp.openById(spreadsheetId);
      const sheet = ss.getSheetByName(sheetName);
      if (!sheet) return json({ success: false, errorCode: 'CATALOG_SHEET_TAB_NOT_FOUND' });
      validateOperationsHeaders(sheet);
      return json({ success: true, result: { spreadsheetTitle: ss.getName(), sheetName } });
    }
    // Large Sheet commits can hold the script-wide lock beyond 20 seconds.
    lock.waitLock(60000);
    const result = body.action === 'stage' ? stageBatch(body, props, spreadsheetId)
      : body.action === 'finalize' ? finalizeSync(body, props, spreadsheetId, sheetName)
      : body.action === 'selected' ? selectProductRows(body, spreadsheetId, sheetName)
      : body.action === 'ack' ? acknowledgeProductRows(body, spreadsheetId, sheetName)
      : body.action === 'pipeline' ? updatePipelineRows(body, spreadsheetId, sheetName)
      : recordProductFailures(body, spreadsheetId, sheetName);
    return json({ success: true, result });
  } catch (error) {
    const message = String(error && error.message || 'CATALOG_SHEET_FAILED');
    const errorCode = /lock timeout|could not obtain.*lock/i.test(message) ? 'CATALOG_SHEET_BUSY'
      : /^[A-Z0-9_]+$/.test(message) ? message : 'CATALOG_SHEET_FAILED';
    const expectedToken = PropertiesService.getScriptProperties().getProperty('A1_SYNC_TOKEN') || '';
    const detail = safeDiagnostic(`${error && error.name || 'Error'}: ${message}`, expectedToken);
    const stack = safeDiagnostic(error && error.stack || '', expectedToken);
    Logger.log(JSON.stringify({
      event: 'A1_CATALOG_SHEET_ERROR', requestId: requestId || 'unavailable',
      action: String(body && body.action || 'unknown'), syncId: String(body && body.syncId || ''),
      errorCode, detail, stack,
    }));
    return json({ success: false, errorCode, errorDetail: detail, requestId: requestId || 'unavailable' });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

/** Claim explicitly checked, current, unique-SKU rows and assign stable IDs before returning them. */
function selectProductRows(body, spreadsheetId, sheetName) {
  const limit = Number(body.limit || 25);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('CATALOG_SHEET_SELECTION_LIMIT_INVALID');
  const sheet = getOperationsSheet(spreadsheetId, sheetName);
  const lastRow = sheet.getLastRow();
  if (lastRow < FIRST_DATA_ROW) return { items: [], rejected: [], remaining: 0 };
  const range = sheet.getRange(FIRST_DATA_ROW, 1, lastRow - FIRST_DATA_ROW + 1, 25);
  const rows = range.getValues();
  const promptVersion = String(body.promptVersion || 'a1-product-video-v1').trim().slice(0, 100) || 'a1-product-video-v1';
  const items = [];
  const rejected = [];
  let remaining = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!isChecked(row[0])) continue;
    if (items.length >= limit) { remaining++; continue; }
    const sku = normalizeSheetSku(row[2]);
    const source = String(row[1] || '').trim();
    const status = internalCatalogStatus(row[11]);
    const previousErrorCode = String(row[17] || '').trim().toUpperCase();
    const catalogItemId = String(row[22] || '').trim();
    let errorCode = '';
    if (!catalogItemId || !isChecked(row[24])) errorCode = 'CATALOG_ITEM_NOT_CURRENT';
    else if (!sku) errorCode = 'SKU_MISSING';
    else if (String(row[23] || '').toLowerCase() !== 'unique') errorCode = 'SKU_CONFLICT';
    else if (!source) errorCode = 'SOURCE_MISSING';
    else if (!['READY', 'SELECTED', 'IMAGE_UPDATE_REQUIRED'].includes(status) && !(status === 'SCANNED' && previousErrorCode === 'IMAGE_INVALID')) errorCode = 'PRODUCT_NOT_READY';
    else if (!isHttpsImageUrl(row[6])) errorCode = 'IMAGE_INVALID';
    if (errorCode) {
      row[0] = false;
      row[17] = errorCode;
      row[18] = 'A1-04';
      row[19] = 'Cập nhật lựa chọn, SKU và URL ảnh; sau đó chọn lại dòng này.';
      row[20] = new Date();
      if (errorCode === 'IMAGE_INVALID') row[11] = sheetCatalogStatus('IMAGE_UPDATE_REQUIRED');
      rejected.push({ catalogItemId, sku, errorCode });
      continue;
    }

    let batchId = String(row[8] || '').trim();
    let jobId = String(row[9] || '').trim();
    let idempotencyKey = String(row[10] || '').trim();
    const expectedKey = sheetIdempotencyKey(source, sku, batchId);
    if (status === 'SELECTED') {
      if (!batchId || !jobId || !idempotencyKey || idempotencyKey !== expectedKey || !/^pjob_[A-Za-z0-9_-]{8,100}$/.test(jobId)) {
        rejected.push({ catalogItemId, sku, errorCode: 'SHEET_JOB_IDENTITY_INVALID' });
        remaining++;
        continue;
      }
    } else {
      batchId = Utilities.getUuid();
      jobId = `pjob_${Utilities.getUuid()}`;
      idempotencyKey = sheetIdempotencyKey(source, sku, batchId);
      row[8] = batchId;
      row[9] = jobId;
      row[10] = idempotencyKey;
      row[11] = sheetCatalogStatus('SELECTED');
    }
    row[21] = String(row[21] || promptVersion);
    row[17] = '';
    row[18] = '';
    row[19] = '';
    row[20] = new Date();
    items.push({
      catalogItemId, source, sku, productKey: String(row[3] || ''), title: String(row[4] || ''),
      productUrl: String(row[5] || ''), imageUrl: String(row[6] || ''), batchId, jobId,
      idempotencyKey, promptVersion: String(row[21] || promptVersion),
    });
  }
  range.setValues(rows);
  return { items, rejected, remaining };
}

/** Mark a submitted job in the Sheet. Repeating the same acknowledgement is safe. */
function acknowledgeProductRows(body, spreadsheetId, sheetName) {
  const items = body.items;
  if (!Array.isArray(items) || !items.length || items.length > 100) throw new Error('CATALOG_SHEET_ACK_INVALID');
  const sheet = getOperationsSheet(spreadsheetId, sheetName);
  const rowIndexes = findCatalogRows(sheet, items);
  const acknowledged = [];
  for (const item of items) {
    const rowNumber = rowIndexes.get(String(item.catalogItemId || ''));
    if (!rowNumber) throw new Error('CATALOG_SHEET_SELECTION_STALE');
    const row = sheet.getRange(rowNumber, 1, 1, 25).getValues()[0];
    const idem = String(item.idempotencyKey || '');
    const jobId = String(item.jobId || '');
    if (!idem || !jobId || String(row[10] || '') !== idem || String(row[9] || '') !== jobId) throw new Error('CATALOG_SHEET_JOB_IDENTITY_CONFLICT');
    const status = internalCatalogStatus(row[11]);
    if (status !== 'SELECTED' && status !== 'QUEUED') throw new Error('CATALOG_SHEET_SELECTION_STALE');
    row[0] = false;
    row[7] = String(item.imageHash || row[7] || '');
    row[11] = sheetCatalogStatus('QUEUED');
    row[17] = '';
    row[18] = '';
    row[19] = '';
    row[20] = new Date();
    if (item.promptVersion) row[21] = String(item.promptVersion).slice(0, 100);
    sheet.getRange(rowNumber, 1, 1, 25).setValues([row]);
    acknowledged.push({ catalogItemId: String(item.catalogItemId), jobId, status: 'QUEUED' });
  }
  return { acknowledged };
}

/** Record only pre-submit image failures; uncertain submission outcomes stay SELECTED for idempotent retry. */
function recordProductFailures(body, spreadsheetId, sheetName) {
  const items = body.items;
  if (!Array.isArray(items) || !items.length || items.length > 100) throw new Error('CATALOG_SHEET_FAILURE_INVALID');
  const sheet = getOperationsSheet(spreadsheetId, sheetName);
  const rowIndexes = findCatalogRows(sheet, items);
  const failed = [];
  for (const item of items) {
    const rowNumber = rowIndexes.get(String(item.catalogItemId || ''));
    if (!rowNumber) throw new Error('CATALOG_SHEET_SELECTION_STALE');
    const row = sheet.getRange(rowNumber, 1, 1, 25).getValues()[0];
    if (String(row[10] || '') !== String(item.idempotencyKey || '') || internalCatalogStatus(row[11]) !== 'SELECTED') {
      throw new Error('CATALOG_SHEET_JOB_IDENTITY_CONFLICT');
    }
    row[0] = false;
    row[11] = sheetCatalogStatus('IMAGE_UPDATE_REQUIRED');
    row[17] = 'IMAGE_INVALID';
    row[18] = 'A1-04';
    row[19] = String(item.details || 'Ảnh không tải được hoặc không phải PNG, JPEG, WebP hợp lệ.').slice(0, 500);
    row[20] = new Date();
    sheet.getRange(rowNumber, 1, 1, 25).setValues([row]);
    failed.push({ catalogItemId: String(item.catalogItemId), status: 'IMAGE_UPDATE_REQUIRED' });
  }
  return { failed };
}

/** Idempotently publish Agent 1/2 state to the exact catalog row that owns the Job ID. */
function updatePipelineRows(body, spreadsheetId, sheetName) {
  const items = body.items;
  if (!Array.isArray(items) || !items.length || items.length > 100) throw new Error('CATALOG_SHEET_PIPELINE_INVALID');
  const sheet = getOperationsSheet(spreadsheetId, sheetName);
  const rowIndexes = findCatalogRows(sheet, items);
  const updated = [];
  for (const item of items) {
    const catalogItemId = String(item.catalogItemId || '');
    const rowNumber = rowIndexes.get(catalogItemId);
    if (!rowNumber) throw new Error('CATALOG_SHEET_SELECTION_STALE');
    const row = sheet.getRange(rowNumber, 1, 1, 25).getValues()[0];
    const jobId = String(item.jobId || ''), idempotencyKey = String(item.idempotencyKey || '');
    if (!jobId || !idempotencyKey || String(row[9] || '') !== jobId || String(row[10] || '') !== idempotencyKey) {
      throw new Error('CATALOG_SHEET_JOB_IDENTITY_CONFLICT');
    }
    const state = String(item.state || '').trim().toUpperCase();
    if (!Object.prototype.hasOwnProperty.call(PIPELINE_SHEET_STATUS, state)) throw new Error('CATALOG_SHEET_PIPELINE_STATE_INVALID');
    const currentLabel = String(row[11] || '').trim();
    const currentState = Object.keys(PIPELINE_SHEET_STATUS).find(key => PIPELINE_SHEET_STATUS[key] === currentLabel)
      || internalCatalogStatus(currentLabel);
    if (currentState !== state && !(PIPELINE_TRANSITIONS[currentState] || []).includes(state)) {
      throw new Error('CATALOG_SHEET_PIPELINE_TRANSITION_INVALID');
    }
    const approval = String(item.approvalState || '').trim().toLowerCase();
    if (!['pending', 'approved', 'redo', 'rejected'].includes(approval)) throw new Error('CATALOG_SHEET_PIPELINE_APPROVAL_INVALID');
    row[11] = PIPELINE_SHEET_STATUS[state];
    row[12] = ({ pending: 'Chờ duyệt', approved: 'Đã duyệt', redo: 'Làm lại', rejected: 'Không duyệt' })[approval];
    if (item.videoDraftUrl !== undefined) row[13] = String(item.videoDraftUrl || '').slice(0, 4000);
    if (item.video1080Path !== undefined) row[14] = String(item.video1080Path || '').slice(0, 2000);
    if (item.outputDirectory !== undefined) row[15] = String(item.outputDirectory || '').slice(0, 2000);
    if (item.finalPath !== undefined) row[16] = String(item.finalPath || '').slice(0, 2000);
    row[17] = String(item.errorCode || '').slice(0, 100);
    row[18] = String(item.errorStage || '').slice(0, 100);
    row[19] = String(item.errorDetails || '').slice(0, 1000);
    row[20] = new Date();
    sheet.getRange(rowNumber, 1, 1, 25).setValues([row]);
    updated.push({ catalogItemId, jobId, state, approvalState: approval });
  }
  return { updated: updated.length, items: updated };
}

function getOperationsSheet(spreadsheetId, sheetName) {
  const sheet = SpreadsheetApp.openById(spreadsheetId).getSheetByName(sheetName);
  if (!sheet) throw new Error('CATALOG_SHEET_TAB_NOT_FOUND');
  validateOperationsHeaders(sheet);
  return sheet;
}

function findCatalogRows(sheet, items) {
  const lastRow = sheet.getLastRow();
  const index = new Map();
  if (lastRow < FIRST_DATA_ROW) return index;
  const ids = sheet.getRange(FIRST_DATA_ROW, 23, lastRow - FIRST_DATA_ROW + 1, 1).getDisplayValues();
  for (let i = 0; i < ids.length; i++) if (ids[i][0]) index.set(String(ids[i][0]), FIRST_DATA_ROW + i);
  return new Map(items.map(item => [String(item.catalogItemId || ''), index.get(String(item.catalogItemId || ''))]));
}

function isChecked(value) { return value === true || String(value).trim().toUpperCase() === 'TRUE'; }
function normalizeSheetSku(value) { return String(value || '').normalize('NFKC').trim().replace(/\s+/g, '').toUpperCase(); }
function normalizeSheetSource(value) {
  const source = String(value || '').normalize('NFKC').trim();
  const withoutScheme = source.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const authority = withoutScheme.split(/[/?#]/, 1)[0].replace(/:\d+$/, '');
  const hostname = authority.toLowerCase().replace(/^www\./, '');
  if (/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,}$/i.test(hostname)) return hostname;
  return source.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
}
function sheetIdempotencyKey(source, sku, batchId) {
  if (!String(batchId || '').trim()) return '';
  const sourceKey = normalizeSheetSource(source);
  const skuKey = normalizeSheetSku(sku);
  return `product:${encodeURIComponent(sourceKey)}:${encodeURIComponent(skuKey)}:batch:${encodeURIComponent(String(batchId).normalize('NFKC').trim())}`;
}
function isHttpsImageUrl(value) {
  const text = String(value || '').normalize('NFKC').trim();
  if (!text || text.length > 4096 || /[\s\\]/.test(text)) return false;
  const match = text.match(/^https:\/\/([^/?#]+)(?:[/?#][^\s]*)?$/i);
  if (!match || match[1].includes('@')) return false;
  const hostname = match[1].replace(/:\d+$/, '').toLowerCase();
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,}$/i.test(hostname)) return false;
  return hostname !== 'localhost' && !hostname.endsWith('.localhost') && !hostname.endsWith('.local');
}

/** Run once from the Apps Script editor to grant/check access before deployment. */
function authorizeA1SheetsAccess() {
  const props = PropertiesService.getScriptProperties();
  const spreadsheetId = props.getProperty('A1_SHEET_ID') || '';
  const sheetName = props.getProperty('A1_SHEET_NAME') || 'Sheet vận hành';
  if (!spreadsheetId) throw new Error('CATALOG_SHEET_ID_NOT_CONFIGURED');
  const sheet = SpreadsheetApp.openById(spreadsheetId).getSheetByName(sheetName);
  if (!sheet) throw new Error('CATALOG_SHEET_TAB_NOT_FOUND');
  validateOperationsHeaders(sheet);
  Logger.log('Google Sheet access and A:V headers are ready.');
}

function json(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function safeEqual(a, b) {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function safeDiagnostic(value, secret) {
  let text = String(value || '').replace(/[\r\n|]/g, ' ');
  if (secret && secret.length >= 8) text = text.split(secret).join('[redacted]');
  return text.replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted]').slice(0, 240);
}

function completedSyncIdKey(sourceKey) {
  return `A1_COMPLETED_SYNC_ID_${String(sourceKey || '').replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

function completedSyncResultKey(sourceKey) {
  return `A1_COMPLETED_SYNC_RESULT_${String(sourceKey || '').replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

function stageBatch(body, props, spreadsheetId) {
  const syncId = String(body.syncId || '');
  const sourceKey = String(body.sourceKey || '');
  const chunkIndex = Number(body.chunkIndex);
  const totalChunks = Number(body.totalChunks);
  const rows = body.rows;
  if (!syncId || !sourceKey || !Number.isInteger(chunkIndex) || !Number.isInteger(totalChunks) ||
      chunkIndex < 0 || totalChunks < 1 || totalChunks > MAX_SYNC_CHUNKS || chunkIndex >= totalChunks ||
      !Array.isArray(rows) || rows.length > 1000) {
    throw new Error('CATALOG_SHEET_BATCH_INVALID');
  }
  if (rows.some(row => !row || row.sourceKey !== sourceKey || !row.id || !row.sourceVariantId)) throw new Error('CATALOG_SHEET_ROW_INVALID');
  if (new Set(rows.map(row => String(row.id))).size !== rows.length) throw new Error('CATALOG_SHEET_ROW_INVALID');

  if (props.getProperty(completedSyncIdKey(sourceKey)) === syncId) {
    return { accepted: true, alreadyCompleted: true, nextChunk: totalChunks, totalChunks };
  }

  const activeId = props.getProperty('A1_ACTIVE_SYNC_ID') || '';
  const finalizingId = props.getProperty('A1_FINALIZE_SYNC_ID') || '';
  if (finalizingId && finalizingId !== syncId) {
    const finalizingSource = String(props.getProperty('A1_FINALIZE_SOURCE') || '');
    if (finalizingSource === sourceKey && props.getProperty('A1_ACTIVE_SYNC_ID') === finalizingId) {
      const resumeChunks = Number(props.getProperty('A1_TOTAL_CHUNKS') || 0);
      return { accepted: true, alreadyCompleted: true, resumeFinalization: true, nextChunk: resumeChunks, totalChunks: resumeChunks };
    }
    throw new Error('CATALOG_SHEET_BUSY');
  }
  const digest = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(rows)));
  if (activeId !== syncId) {
    if (chunkIndex !== 0) throw new Error('CATALOG_SHEET_SYNC_NOT_STARTED');
    const staging = getStagingSheet(SpreadsheetApp.openById(spreadsheetId));
    staging.clearContents();
    staging.getRange(1, 1, 1, STAGE_HEADERS.length).setValues([STAGE_HEADERS]);
    props.setProperties({
      A1_ACTIVE_SYNC_ID: syncId,
      A1_ACTIVE_SOURCE: sourceKey,
      A1_TOTAL_CHUNKS: String(totalChunks),
      A1_NEXT_CHUNK: '0',
    });
    clearFinalizeState(props);
  }
  if (props.getProperty('A1_ACTIVE_SOURCE') !== sourceKey || Number(props.getProperty('A1_TOTAL_CHUNKS')) !== totalChunks) {
    throw new Error('CATALOG_SHEET_SYNC_MISMATCH');
  }

  const nextChunk = Number(props.getProperty('A1_NEXT_CHUNK') || 0);
  const digestKey = `A1_SYNC_${syncId}_${chunkIndex}`;
  if (chunkIndex < nextChunk) {
    if (props.getProperty(digestKey) !== digest) throw new Error('CATALOG_SHEET_CHUNK_CONFLICT');
    return { accepted: true, alreadyAccepted: true, nextChunk, totalChunks };
  }
  if (chunkIndex !== nextChunk) throw new Error('CATALOG_SHEET_CHUNK_OUT_OF_ORDER');
  const stageRows = rows.map(row => [
    row.id, sourceKey, row.sourceProductId || '', row.sourceVariantId || '', row.title || '', row.variantTitle || '',
    row.sku || '', row.productKey || '', row.productUrl || '', row.imageUrl || '', row.imageAlt || '', row.vendor || '',
    row.productType || '', row.status || '', !!row.availableForSale, row.price || '', row.currencyCode || '',
    row.skuMatchStatus || '', !!row.selectionEligible, Number(row.syncedAt) || Date.now(),
  ]);
  const staging = getStagingSheet(SpreadsheetApp.openById(spreadsheetId));
  if (stageRows.length) {
    const first = staging.getLastRow() + 1;
    ensureRowCapacity(staging, first + stageRows.length - 1);
    // The staging rows are the 20 Shopify fields; the 21st commitRow column is
    // reserved for finalizeSync and is populated after all chunks arrive.
    staging.getRange(first, 1, stageRows.length, STAGE_HEADERS.length - 1).setValues(stageRows);
  }
  props.setProperty(digestKey, digest);
  props.setProperty('A1_NEXT_CHUNK', String(nextChunk + 1));
  return { accepted: true, alreadyAccepted: false, nextChunk: nextChunk + 1, totalChunks };
}

function finalizeSync(body, props, spreadsheetId, sheetName) {
  const requestedSyncId = String(body.syncId || '');
  if (!requestedSyncId) throw new Error('CATALOG_SHEET_SYNC_NOT_FOUND');
  const sourceKey = String(body.sourceKey || '');
  const finalizingId = props.getProperty('A1_FINALIZE_SYNC_ID') || '';
  const canResumeFinalize = !!finalizingId &&
    props.getProperty('A1_FINALIZE_SOURCE') === sourceKey &&
    props.getProperty('A1_ACTIVE_SYNC_ID') === finalizingId;
  const syncId = canResumeFinalize ? finalizingId : requestedSyncId;
  if (props.getProperty(completedSyncIdKey(sourceKey)) === syncId) {
    return { ...JSON.parse(props.getProperty(completedSyncResultKey(sourceKey)) || '{}'), unchanged: true };
  }
  if (props.getProperty('A1_COMPLETED_SYNC_ID') === syncId) {
    return { ...JSON.parse(props.getProperty('A1_COMPLETED_SYNC_RESULT') || '{}'), unchanged: true };
  }
  if (props.getProperty('A1_ACTIVE_SYNC_ID') !== syncId) throw new Error('CATALOG_SHEET_SYNC_NOT_FOUND');
  if (sourceKey !== String(props.getProperty('A1_ACTIVE_SOURCE') || '')) throw new Error('CATALOG_SHEET_SYNC_MISMATCH');
  const totalChunks = Number(props.getProperty('A1_TOTAL_CHUNKS'));
  if ((!canResumeFinalize && Number(body.totalChunks) !== totalChunks) || Number(props.getProperty('A1_NEXT_CHUNK')) !== totalChunks) {
    throw new Error('CATALOG_SHEET_SYNC_INCOMPLETE');
  }

  const ss = SpreadsheetApp.openById(spreadsheetId);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error('CATALOG_SHEET_TAB_NOT_FOUND');
  ensureOperationsHeaders(sheet);
  const stage = getStagingSheet(ss);
  const stagedLastRow = stage.getLastRow();
  if (stagedLastRow < 2) throw new Error('CATALOG_SHEET_SYNC_EMPTY');
  const rawStagedCount = stagedLastRow - 1;
  // Enforce product-level uniqueness server-side too, even if an older client
  // stages every Shopify variant instead of one representative per product.
  const stagedCount = compactStagedRowsByProduct(stage, rawStagedCount);
  if (!stagedCount) throw new Error('CATALOG_SHEET_SYNC_EMPTY');

  if (!props.getProperty('A1_FINALIZE_SYNC_ID')) {
    const prepared = prepareFinalizeSync(sheet, stage, sourceKey, stagedCount);
    props.setProperties({
      A1_FINALIZE_SYNC_ID: syncId,
      A1_FINALIZE_SOURCE: sourceKey,
      A1_FINALIZE_PHASE: 'commit',
      A1_FINALIZE_OFFSET: '0',
      A1_FINALIZE_TOTAL: String(stagedCount),
      A1_FINALIZE_INSERTED: String(prepared.inserted),
      A1_FINALIZE_UPDATED: String(prepared.updated),
      A1_FINALIZE_RETAINED: String(prepared.retained),
    });
    return { done: false, phase: 'commit', processed: 0, total: stagedCount };
  }
  if (props.getProperty('A1_FINALIZE_SYNC_ID') !== syncId || props.getProperty('A1_FINALIZE_SOURCE') !== sourceKey) {
    throw new Error('CATALOG_SHEET_BUSY');
  }

  const phase = props.getProperty('A1_FINALIZE_PHASE') || '';
  const total = Number(props.getProperty('A1_FINALIZE_TOTAL') || 0);
  if (phase === 'commit') {
    const offset = Number(props.getProperty('A1_FINALIZE_OFFSET') || 0);
    if (offset < total) {
      const count = Math.min(FINALIZE_BATCH_SIZE, total - offset);
      writeFinalizeChunk(sheet, stage, offset, count);
      const processed = offset + count;
      props.setProperty('A1_FINALIZE_OFFSET', String(processed));
      if (processed >= total) props.setProperty('A1_FINALIZE_PHASE', 'deactivate');
      return { done: false, phase: processed >= total ? 'deactivate' : 'commit', processed, total };
    }
    props.setProperty('A1_FINALIZE_PHASE', 'deactivate');
    return { done: false, phase: 'deactivate', processed: total, total };
  }
  if (phase !== 'deactivate') throw new Error('CATALOG_SHEET_FINALIZE_STATE_INVALID');

  deactivateStaleSourceRows(sheet, stage, sourceKey, total);
  const result = {
    received: total,
    inserted: Number(props.getProperty('A1_FINALIZE_INSERTED') || 0),
    updated: Number(props.getProperty('A1_FINALIZE_UPDATED') || 0),
    retained: Number(props.getProperty('A1_FINALIZE_RETAINED') || 0),
    sheetName,
    unchanged: false,
  };
  props.setProperty(completedSyncIdKey(sourceKey), syncId);
  props.setProperty(completedSyncResultKey(sourceKey), JSON.stringify(result));
  props.setProperty('A1_COMPLETED_SYNC_ID', syncId);
  props.setProperty('A1_COMPLETED_SYNC_RESULT', JSON.stringify(result));
  const stageSheet = getStagingSheet(ss);
  stageSheet.clearContents();
  props.deleteProperty('A1_ACTIVE_SYNC_ID');
  props.deleteProperty('A1_ACTIVE_SOURCE');
  props.deleteProperty('A1_TOTAL_CHUNKS');
  props.deleteProperty('A1_NEXT_CHUNK');
  for (let i = 0; i < totalChunks; i++) props.deleteProperty(`A1_SYNC_${syncId}_${i}`);
  clearFinalizeState(props);
  return { done: true, ...result };
}

function prepareFinalizeSync(sheet, stage, sourceKey, stagedCount) {
  const lastRow = sheet.getLastRow();
  const existingCount = Math.max(0, lastRow - FIRST_DATA_ROW + 1);
  const oldSources = existingCount ? sheet.getRange(FIRST_DATA_ROW, 2, existingCount, 1).getDisplayValues() : [];
  const oldProductKeys = existingCount ? sheet.getRange(FIRST_DATA_ROW, 4, existingCount, 1).getDisplayValues() : [];
  const oldItemIds = existingCount ? sheet.getRange(FIRST_DATA_ROW, 23, existingCount, 1).getDisplayValues() : [];
  const rowByItemId = new Map();
  const rowByProductKey = new Map();
  let retained = 0;
  for (let i = 0; i < existingCount; i++) {
    const itemSource = String(oldSources[i][0] || '');
    const itemId = String(oldItemIds[i][0] || '');
    const productKey = String(oldProductKeys[i][0] || '');
    const rowNumber = FIRST_DATA_ROW + i;
    if (itemId) rowByItemId.set(`${itemSource}\u0000${itemId}`, rowNumber);
    if (productKey) rowByProductKey.set(productKey, rowNumber);
    if (itemSource !== sourceKey) retained++;
  }

  const ids = stage.getRange(2, 1, stagedCount, 1).getDisplayValues();
  const sources = stage.getRange(2, 2, stagedCount, 1).getDisplayValues();
  const productKeys = stage.getRange(2, 8, stagedCount, 1).getDisplayValues();
  const seen = new Set();
  const targetRows = [];
  let nextRow = lastRow + 1;
  let inserted = 0;
  let updated = 0;
  for (let i = 0; i < stagedCount; i++) {
    const itemId = String(ids[i][0] || '');
    const itemSource = String(sources[i][0] || '');
    const productKey = String(productKeys[i][0] || '');
    const identity = `${itemSource}\u0000${itemId}`;
    if (!itemId || !itemSource || seen.has(identity)) throw new Error('CATALOG_SHEET_ROW_DUPLICATE');
    seen.add(identity);
    let rowNumber = rowByItemId.get(identity);
    if (rowNumber === undefined && productKey) rowNumber = rowByProductKey.get(productKey);
    if (rowNumber === undefined) {
      rowNumber = nextRow++;
      inserted++;
    } else {
      updated++;
    }
    rowByItemId.set(identity, rowNumber);
    if (productKey) rowByProductKey.set(productKey, rowNumber);
    targetRows.push([rowNumber]);
  }
  ensureRowCapacity(sheet, nextRow - 1);
  ensureColumnCapacity(stage, STAGE_HEADERS.length);
  stage.getRange(2, STAGE_HEADERS.length, stagedCount, 1).setValues(targetRows);
  stage.getRange(2, 1, stagedCount, STAGE_HEADERS.length).sort({ column: STAGE_HEADERS.length, ascending: true });
  return { inserted, updated, retained };
}

function writeFinalizeChunk(sheet, stage, offset, count) {
  const staged = stage.getRange(2 + offset, 1, count, STAGE_HEADERS.length).getValues();
  const entries = staged.map((item, index) => ({ item, targetRow: Number(item[20]), order: index }));
  if (entries.some(entry => !Number.isInteger(entry.targetRow) || entry.targetRow < FIRST_DATA_ROW)) {
    throw new Error('CATALOG_SHEET_FINALIZE_TARGET_INVALID');
  }
  entries.sort((a, b) => a.targetRow - b.targetRow || a.order - b.order);
  const existingLastRow = sheet.getLastRow();

  // Products already in the Sheet can be thousands of rows apart because the
  // old catalog stored one row per Shopify variant. A get/set call per tiny
  // group takes longer than Apps Script's six-minute execution limit. Update
  // bounded row windows instead, preserving untouched values and formulas.
  const windowSize = 15000;
  const windows = new Map();
  for (const entry of entries) {
    const windowIndex = Math.floor((entry.targetRow - FIRST_DATA_ROW) / windowSize);
    if (!windows.has(windowIndex)) windows.set(windowIndex, new Map());
    const byRow = windows.get(windowIndex);
    if (!byRow.has(entry.targetRow)) byRow.set(entry.targetRow, []);
    byRow.get(entry.targetRow).push(entry.item);
  }

  const now = new Date();
  for (const [windowIndex, byRow] of windows) {
    const targetRows = [...byRow.keys()];
    const firstRow = Math.min(...targetRows);
    const lastRow = Math.max(...targetRows);
    const range = sheet.getRange(firstRow, 1, lastRow - firstRow + 1, 25);
    const values = range.getValues();
    const formulas = range.getFormulas();
    for (let r = 0; r < values.length; r++) {
      for (let c = 0; c < values[r].length; c++) {
        if (formulas[r][c]) values[r][c] = formulas[r][c];
      }
    }
    for (const [rowNumber, items] of byRow) {
      let row = values[rowNumber - firstRow];
      for (const item of items) row = mergeCatalogItemRow(row, item, rowNumber <= existingLastRow, now);
      values[rowNumber - firstRow] = row;
    }
    sheet.getRange(firstRow, 1, values.length, 25).setValues(values);
  }
}

function mergeCatalogItemRow(oldRow, item, existed, now) {
  const [catalogItemId, itemSource, , , title, variantTitle, sku, productKey, productUrl, imageUrl, , , , status,
    availableForSale, , , skuMatchStatus, selectionEligible] = item;
  const old = existed ? oldRow : null;
  const oldImageUrl = old ? String(old[6] || '') : '';
  const sameProductIdentity = !!old && String(old[3] || '') === String(productKey || '');
  const row = old ? [...old] : Array(25).fill('');
  row[0] = sameProductIdentity ? (old[0] === true || String(old[0]).toUpperCase() === 'TRUE') : false;
  row[1] = itemSource;
  row[2] = sku;
  row[3] = productKey || '';
  row[4] = variantTitle && variantTitle !== 'Default' ? `${title} / ${variantTitle}` : title;
  row[5] = productUrl;
  row[6] = imageUrl;
  if (!sameProductIdentity || oldImageUrl !== String(imageUrl || '')) row[7] = '';
  if (!sameProductIdentity) {
    for (let c = 8; c <= 21; c++) row[c] = '';
    row[11] = sheetCatalogStatus(selectionEligible && availableForSale && String(status).toUpperCase() === 'ACTIVE' ? 'READY' : 'SCANNED');
    row[12] = 'Chờ duyệt';
  }
  row[20] = now;
  row[22] = String(catalogItemId);
  row[23] = skuMatchStatus;
  row[24] = true;
  return row;
}

function deactivateStaleSourceRows(sheet, stage, sourceKey, total) {
  const stagedIds = new Set(stage.getRange(2, 1, total, 1).getDisplayValues().map(row => String(row[0] || '')));
  const lastRow = sheet.getLastRow();
  const existingCount = Math.max(0, lastRow - FIRST_DATA_ROW + 1);
  if (!existingCount) return;
  const sources = sheet.getRange(FIRST_DATA_ROW, 2, existingCount, 1).getDisplayValues();
  const itemIds = sheet.getRange(FIRST_DATA_ROW, 23, existingCount, 1).getDisplayValues();
  const currentFlags = sheet.getRange(FIRST_DATA_ROW, 25, existingCount, 1).getValues();
  const productUrls = sheet.getRange(FIRST_DATA_ROW, 6, existingCount, 1).getDisplayValues();
  let changed = false;
  for (let i = 0; i < existingCount; i++) {
    if (String(sources[i][0] || '') === sourceKey && !stagedIds.has(String(itemIds[i][0] || '')) && currentFlags[i][0] !== false) {
      currentFlags[i][0] = false;
      changed = true;
    }
  }
  if (changed) sheet.getRange(FIRST_DATA_ROW, 25, existingCount, 1).setValues(currentFlags);
  clearSafeLegacyProductDuplicates(sheet, sourceKey, existingCount, sources, productUrls, currentFlags);
}

function normalizeProductUrl(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
}

function compactStagedRowsByProduct(stage, stagedCount) {
  if (stagedCount <= 1) return stagedCount;
  const width = STAGE_HEADERS.length - 1;
  const staged = stage.getRange(2, 1, stagedCount, width).getValues();
  const bestByProduct = new Map();
  const parentIdentity = row => {
    const productUrl = normalizeProductUrl(row[8]);
    return productUrl ? `url:${productUrl}` : String(row[2] || row[3] || row[0]);
  };
  const score = row => (row[18] === true ? 64 : 0)
    + (String(row[17] || '').toLowerCase() === 'unique' ? 32 : 0)
    + (String(row[9] || '').startsWith('https://') ? 16 : 0)
    + (row[14] === true ? 8 : 0)
    + (String(row[13] || '').toUpperCase() === 'ACTIVE' ? 4 : 0)
    + (String(row[6] || '').trim() ? 2 : 0);
  for (const row of staged) {
    const source = String(row[1] || '');
    const identity = `${source}\u0000${parentIdentity(row)}`;
    const current = bestByProduct.get(identity);
    const candidateScore = score(row);
    const currentScore = current ? score(current) : -1;
    if (!current || candidateScore > currentScore || (candidateScore === currentScore
      && String(row[3] || row[0]).localeCompare(String(current[3] || current[0])) < 0)) {
      bestByProduct.set(identity, row);
    }
  }
  const compacted = [...bestByProduct.values()];
  let needsRewrite = compacted.length !== stagedCount;
  for (const row of compacted) {
    const canonicalId = `catalog-product:${encodeURIComponent(String(row[1] || ''))}:${encodeURIComponent(parentIdentity(row))}`;
    if (String(row[0] || '') !== canonicalId) needsRewrite = true;
    row[0] = canonicalId;
  }
  if (!needsRewrite) return stagedCount;
  stage.getRange(2, 1, compacted.length, width).setValues(compacted);
  if (compacted.length < stagedCount) {
    stage.getRange(2 + compacted.length, 1, stagedCount - compacted.length, STAGE_HEADERS.length).clearContent();
  }
  return compacted.length;
}

/** Remove only untouched legacy variant rows once their product has a current representative. */
function clearSafeLegacyProductDuplicates(sheet, sourceKey, existingCount, sources, productUrls, currentFlags) {
  if (!existingCount) return;
  const productRows = new Map();
  for (let i = 0; i < existingCount; i++) {
    const source = String(sources[i][0] || '').trim();
    const productUrl = normalizeProductUrl(productUrls[i][0]);
    if (source !== sourceKey || !productUrl) continue;
    const key = `${source}\u0000${productUrl}`;
    const group = productRows.get(key) || [];
    group.push({ rowNumber: FIRST_DATA_ROW + i, isCurrent: isChecked(currentFlags[i][0]) });
    productRows.set(key, group);
  }

  const candidateRows = [];
  for (const group of productRows.values()) {
    if (group.length < 2 || !group.some(entry => entry.isCurrent)) continue;
    for (const entry of group) {
      if (!entry.isCurrent) candidateRows.push(entry.rowNumber);
    }
  }
  if (!candidateRows.length) return;
  candidateRows.sort((a, b) => a - b);

  // Inspect only duplicate candidates in bounded windows. Reading all 25
  // columns for every row in a large, multi-source Sheet is wasteful.
  const inspectWindowSize = 15000;
  const candidatesByWindow = new Map();
  for (const rowNumber of candidateRows) {
    const windowIndex = Math.floor((rowNumber - FIRST_DATA_ROW) / inspectWindowSize);
    if (!candidatesByWindow.has(windowIndex)) candidatesByWindow.set(windowIndex, []);
    candidatesByWindow.get(windowIndex).push(rowNumber);
  }
  const rowsToClear = [];
  for (const [windowIndex, rows] of candidatesByWindow) {
    const firstRow = rows[0];
    const lastRow = rows[rows.length - 1];
    const values = sheet.getRange(firstRow, 1, lastRow - firstRow + 1, 22).getValues();
    for (const rowNumber of rows) {
      const row = values[rowNumber - firstRow];
      if (isChecked(row[0])) continue;
      const batchJobState = [8, 9, 10].some(index => String(row[index] || '').trim());
      const workflowState = [7, 13, 14, 15, 16, 17, 18, 19, 21].some(index => String(row[index] || '').trim());
      const approvalState = String(row[12] || '').trim().toLocaleLowerCase('vi-VN');
      const status = internalCatalogStatus(row[11]);
      if (!batchJobState && !workflowState && (!approvalState || approvalState === 'pending' || approvalState === 'chờ duyệt')
        && (!status || status === 'SCANNED' || status === 'READY')) rowsToClear.push(rowNumber);
    }
  }
  if (!rowsToClear.length) return;
  rowsToClear.sort((a, b) => a - b);
  const ranges = [];
  let start = rowsToClear[0];
  let end = start;
  for (let i = 1; i <= rowsToClear.length; i++) {
    const next = rowsToClear[i];
    if (next === end + 1) { end = next; continue; }
    ranges.push(`A${start}:Y${end}`);
    start = next;
    end = next;
  }

  // A separate Range.clearContent() call per product is extremely slow for
  // catalogs with thousands of products. Clear bounded RangeList batches so
  // Apps Script stays within its execution limit. Re-running after a timeout
  // is safe: already-cleared rows no longer qualify as legacy duplicates.
  const rangeBatchSize = 500;
  for (let i = 0; i < ranges.length; i += rangeBatchSize) {
    sheet.getRangeList(ranges.slice(i, i + rangeBatchSize)).clearContent();
  }
}

function clearFinalizeState(props) {
  for (const key of ['A1_FINALIZE_SYNC_ID', 'A1_FINALIZE_SOURCE', 'A1_FINALIZE_PHASE', 'A1_FINALIZE_OFFSET',
    'A1_FINALIZE_TOTAL', 'A1_FINALIZE_INSERTED', 'A1_FINALIZE_UPDATED', 'A1_FINALIZE_RETAINED']) {
    props.deleteProperty(key);
  }
}

function ensureOperationsHeaders(sheet) {
  ensureColumnCapacity(sheet, BASE_HEADERS.length + EXTRA_HEADERS.length);
  validateOperationsHeaders(sheet);
  sheet.getRange(HEADER_ROW, BASE_HEADERS.length + 1, 1, EXTRA_HEADERS.length).setValues([EXTRA_HEADERS]);
}

function validateOperationsHeaders(sheet) {
  if (sheet.getMaxColumns() < BASE_HEADERS.length || sheet.getMaxRows() < HEADER_ROW) {
    throw new Error('CATALOG_SHEET_HEADERS_MISMATCH');
  }
  const current = sheet.getRange(HEADER_ROW, 1, 1, BASE_HEADERS.length).getDisplayValues()[0];
  const normalized = current.map(value => String(value || '').trim().toLowerCase());
  const expected = BASE_HEADERS.map(value => value.toLowerCase());
  if (normalized.some((value, i) => value !== expected[i])) throw new Error('CATALOG_SHEET_HEADERS_MISMATCH');
}

function getStagingSheet(ss) {
  let sheet = ss.getSheetByName(STAGE_TAB);
  if (!sheet) {
    sheet = ss.insertSheet(STAGE_TAB);
    sheet.hideSheet();
  }
  return sheet;
}

function ensureRowCapacity(sheet, requiredLastRow) {
  const current = sheet.getMaxRows();
  if (current < requiredLastRow) sheet.insertRowsAfter(current, requiredLastRow - current);
}

function ensureColumnCapacity(sheet, requiredLastColumn) {
  const current = sheet.getMaxColumns();
  if (current < requiredLastColumn) sheet.insertColumnsAfter(current, requiredLastColumn - current);
}
