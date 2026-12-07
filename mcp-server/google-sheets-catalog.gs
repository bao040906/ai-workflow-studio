/**
 * AI Workflow Studio Google Sheets catalog writer (A1-03; Ani A1-02 + Dragon A1-01).
 * Deploy as a Google Apps Script Web App. The API token is stored in Script Properties.
 */
const STAGE_TAB = '__A1_Catalog_Staging';
const HEADER_ROW = 4;
const FIRST_DATA_ROW = 5;
const MIN_SYNC_TOKEN_LENGTH = 32;
const MAX_SYNC_CHUNKS = 2000;
const BASE_HEADERS = [
  'Chọn', 'Nguồn', 'SKU', 'Product key', 'Tên sản phẩm', 'URL sản phẩm', 'URL ảnh gốc', 'Hash ảnh',
  'Batch ID', 'Job ID', 'Idempotency key', 'Trạng thái', 'Trạng thái duyệt', 'Video nháp URL',
  'Tệp 1080p', 'Thư mục đầu ra', 'Tệp cuối (path)', 'Error code', 'Error stage', 'Error details',
  'Cập nhật lúc', 'Prompt version',
];
const EXTRA_HEADERS = ['Catalog item ID', 'SKU match', 'Đồng bộ mới nhất'];
const STAGE_HEADERS = [
  'catalogItemId', 'sourceKey', 'sourceProductId', 'sourceVariantId', 'title', 'variantTitle', 'sku',
  'productKey', 'productUrl', 'imageUrl', 'imageAlt', 'vendor', 'productType', 'status',
  'availableForSale', 'price', 'currencyCode', 'skuMatchStatus', 'selectionEligible', 'syncedAt',
];

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse(e && e.postData && e.postData.contents || '{}');
    const props = PropertiesService.getScriptProperties();
    const expected = props.getProperty('A1_SYNC_TOKEN') || '';
    if (expected.length < MIN_SYNC_TOKEN_LENGTH) return json({ success: false, errorCode: 'CATALOG_SHEET_TOKEN_NOT_CONFIGURED' });
    if (!safeEqual(String(body.token || ''), expected)) return json({ success: false, errorCode: 'CATALOG_SHEET_TOKEN_INVALID' });
    const spreadsheetId = props.getProperty('A1_SHEET_ID') || '';
    const sheetName = props.getProperty('A1_SHEET_NAME') || 'Sheet vận hành';
    if (!spreadsheetId) return json({ success: false, errorCode: 'CATALOG_SHEET_ID_NOT_CONFIGURED' });
    if (!['test', 'stage', 'finalize'].includes(String(body.action || ''))) return json({ success: false, errorCode: 'CATALOG_SHEET_ACTION_INVALID' });
    if (body.action === 'test') {
      const ss = SpreadsheetApp.openById(spreadsheetId);
      const sheet = ss.getSheetByName(sheetName);
      if (!sheet) return json({ success: false, errorCode: 'CATALOG_SHEET_TAB_NOT_FOUND' });
      validateOperationsHeaders(sheet);
      return json({ success: true, result: { spreadsheetTitle: ss.getName(), sheetName } });
    }
    lock.waitLock(20000);
    const result = body.action === 'stage' ? stageBatch(body, props, spreadsheetId) : finalizeSync(body, props, spreadsheetId, sheetName);
    return json({ success: true, result });
  } catch (error) {
    const message = String(error && error.message || 'CATALOG_SHEET_FAILED');
    return json({ success: false, errorCode: /^[A-Z0-9_]+$/.test(message) ? message : 'CATALOG_SHEET_FAILED' });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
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

  const activeId = props.getProperty('A1_ACTIVE_SYNC_ID') || '';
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
    staging.getRange(first, 1, stageRows.length, STAGE_HEADERS.length).setValues(stageRows);
  }
  props.setProperty(digestKey, digest);
  props.setProperty('A1_NEXT_CHUNK', String(nextChunk + 1));
  return { accepted: true, alreadyAccepted: false, nextChunk: nextChunk + 1, totalChunks };
}

function finalizeSync(body, props, spreadsheetId, sheetName) {
  const syncId = String(body.syncId || '');
  if (!syncId) throw new Error('CATALOG_SHEET_SYNC_NOT_FOUND');
  if (props.getProperty('A1_COMPLETED_SYNC_ID') === syncId) return JSON.parse(props.getProperty('A1_COMPLETED_SYNC_RESULT') || '{}');
  if (props.getProperty('A1_ACTIVE_SYNC_ID') !== syncId) throw new Error('CATALOG_SHEET_SYNC_NOT_FOUND');
  if (String(body.sourceKey || '') !== String(props.getProperty('A1_ACTIVE_SOURCE') || '')) throw new Error('CATALOG_SHEET_SYNC_MISMATCH');
  const totalChunks = Number(props.getProperty('A1_TOTAL_CHUNKS'));
  if (Number(body.totalChunks) !== totalChunks || Number(props.getProperty('A1_NEXT_CHUNK')) !== totalChunks) throw new Error('CATALOG_SHEET_SYNC_INCOMPLETE');

  const ss = SpreadsheetApp.openById(spreadsheetId);
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error('CATALOG_SHEET_TAB_NOT_FOUND');
  ensureOperationsHeaders(sheet);
  const stage = getStagingSheet(ss);
  const stagedLastRow = stage.getLastRow();
  if (stagedLastRow < 2) throw new Error('CATALOG_SHEET_SYNC_EMPTY');
  const staged = stage.getRange(2, 1, stagedLastRow - 1, STAGE_HEADERS.length).getValues();
  const sourceKey = props.getProperty('A1_ACTIVE_SOURCE') || '';
  const now = new Date();

  const lastRow = sheet.getLastRow();
  const oldRows = lastRow >= FIRST_DATA_ROW ? sheet.getRange(FIRST_DATA_ROW, 1, lastRow - FIRST_DATA_ROW + 1, 25).getValues() : [];
  const rowByItemId = new Map();
  const rowByProductKey = new Map();
  // Keep row positions intact. Compacting blank rows here can shift jobs/statuses
  // onto another product and leave the previous last row duplicated in the Sheet.
  const merged = oldRows.map(row => [...row]);
  for (let i = 0; i < oldRows.length; i++) {
    const row = [...oldRows[i]];
    const catalogItemId = String(row[22] || '');
    const productKey = String(row[3] || '');
    if (catalogItemId) rowByItemId.set(catalogItemId, i);
    if (productKey) rowByProductKey.set(productKey, i);
  }
  const seen = new Set();
  let inserted = 0;
  let updated = 0;
  for (const item of staged) {
    const [catalogItemId, itemSource, , , title, variantTitle, sku, productKey, productUrl, imageUrl, , , , status,
      availableForSale, , , skuMatchStatus, selectionEligible] = item;
    const stableKey = String(catalogItemId);
    let oldIndex = rowByItemId.get(stableKey);
    if (oldIndex === undefined && productKey) oldIndex = rowByProductKey.get(String(productKey));
    const old = oldIndex === undefined ? null : merged[oldIndex];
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
      row[11] = selectionEligible && availableForSale && String(status).toUpperCase() === 'ACTIVE' ? 'READY' : 'SCANNED';
      row[12] = 'pending';
    }
    row[20] = now;
    row[22] = stableKey;
    row[23] = skuMatchStatus;
    row[24] = true;
    if (oldIndex === undefined) {
      merged.push(row);
      rowByItemId.set(stableKey, merged.length - 1);
      if (productKey) rowByProductKey.set(String(productKey), merged.length - 1);
      inserted++;
    } else {
      merged[oldIndex] = row;
      updated++;
    }
    seen.add(stableKey);
  }

  let retained = 0;
  for (const row of merged) {
    if (String(row[1] || '') === sourceKey && !seen.has(String(row[22] || ''))) row[24] = false;
    else if (String(row[1] || '') !== sourceKey) retained++;
  }
  if (merged.length) {
    ensureRowCapacity(sheet, FIRST_DATA_ROW + merged.length - 1);
    sheet.getRange(FIRST_DATA_ROW, 1, merged.length, 25).setValues(merged);
  }
  const result = { received: staged.length, inserted, updated, retained, sheetName };
  props.setProperty('A1_COMPLETED_SYNC_ID', syncId);
  props.setProperty('A1_COMPLETED_SYNC_RESULT', JSON.stringify(result));
  const stageSheet = getStagingSheet(ss);
  stageSheet.clearContents();
  props.deleteProperty('A1_ACTIVE_SYNC_ID');
  props.deleteProperty('A1_ACTIVE_SOURCE');
  props.deleteProperty('A1_TOTAL_CHUNKS');
  props.deleteProperty('A1_NEXT_CHUNK');
  for (let i = 0; i < totalChunks; i++) props.deleteProperty(`A1_SYNC_${syncId}_${i}`);
  return result;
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

