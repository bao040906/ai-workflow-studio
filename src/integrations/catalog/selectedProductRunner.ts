import { db } from '../../storage/db';
import { sendWithCanvasBridgeRecovery } from './canvasBridgeTransport';
import { pipelineRunStore } from '../../pipeline/pipelineRunStore';
import type { PipelineRun } from '../../pipeline/schema';

const BRIDGE_URL = 'http://127.0.0.1:8765';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_SELECTED_PRODUCTS = 25;

export interface SelectedCatalogProduct {
  catalogItemId: string;
  source: string;
  sku: string;
  productKey: string;
  title: string;
  productUrl: string;
  imageUrl: string;
  batchId: string;
  jobId: string;
  idempotencyKey: string;
  promptVersion: string;
}

export interface Agent1RunOptions {
  provider: 'flow' | 'muse';
  ratio: string;
  promptVersion: string;
}

export interface Agent1RunSummary {
  selected: number;
  queued: number;
  imageFailed: number;
  pendingRetry: number;
  rejected: number;
  remaining: number;
  lastError?: string;
}

const CANVAS_URL_PATTERNS = [
  'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/canvas*',
  'http://127.0.0.1:5174/canvas*',
];

async function postToBridge(path: string, token: string, body: Record<string, unknown>): Promise<any> {
  if (!token.trim()) throw new Error('CATALOG_BRIDGE_TOKEN_REQUIRED');
  let response: Response;
  try {
    response = await fetch(`${BRIDGE_URL}${path}`, {
      method: 'POST', mode: 'cors',
      headers: { Authorization: `Bearer ${token.trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(180_000),
      targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' });
  } catch (error: any) {
    throw new Error(`CATALOG_BRIDGE_UNAVAILABLE|${String(error?.name || 'NetworkError')}: ${String(error?.message || 'Request failed').slice(0, 120)}`);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) throw new Error(result.errorCode || 'CATALOG_SHEET_REQUEST_FAILED');
  return result.result || result;
}

function safePublicHttpsUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('IMAGE_URL_INVALID'); }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const privateHost = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '::1'
    || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)
    || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (url.protocol !== 'https:' || !host || url.username || url.password || privateHost) throw new Error('IMAGE_URL_INVALID');
  return url;
}

async function readLimited(response: Response): Promise<Uint8Array> {
  const length = Number(response.headers.get('content-length') || 0);
  if (length > MAX_IMAGE_BYTES) throw new Error('IMAGE_TOO_LARGE');
  if (!response.body) {
    const blob = await response.blob();
    if (blob.size > MAX_IMAGE_BYTES) throw new Error('IMAGE_TOO_LARGE');
    return new Uint8Array(await blob.arrayBuffer());
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_IMAGE_BYTES) {
        await reader.cancel();
        throw new Error('IMAGE_TOO_LARGE');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

function sniffImageMime(bytes: Uint8Array): string {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  throw new Error('IMAGE_FORMAT_UNSUPPORTED');
}

export async function downloadAndStoreImage(product: SelectedCatalogProduct): Promise<{ id: string; hash: string; dataUrl: string }> {
  safePublicHttpsUrl(product.imageUrl);
  let response: Response;
  try {
    response = await fetch(product.imageUrl, { credentials: 'omit', redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(45_000) });
  } catch (error: any) {
    throw new Error(`IMAGE_DOWNLOAD_FAILED: ${String(error?.name || 'NetworkError')}`);
  }
  if (!response.ok) throw new Error(`IMAGE_HTTP_${response.status}`);
  safePublicHttpsUrl(response.url || product.imageUrl);
  const bytes = await readLimited(response);
  const mimeType = sniffImageMime(bytes);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType });
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(blob);
      if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 50_000_000) throw new Error('IMAGE_DIMENSIONS_INVALID');
    } catch (error: any) {
      if (error?.message === 'IMAGE_DIMENSIONS_INVALID') throw error;
      throw new Error('IMAGE_DECODE_FAILED');
    } finally { bitmap?.close(); }
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes.buffer as ArrayBuffer);
  const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
  const id = `a1img_${hash}`;
  const filename = `${product.sku.replace(/[^A-Za-z0-9._-]/g, '_')}.${mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1]}`;
  await db.media.put({
    id, name: filename, mimeType, size: blob.size, data: blob, createdAt: Date.now(),
    provenance: { source: 'extract', taskId: product.jobId },
  });
  if (typeof FileReader === 'undefined') {
    let binary = ''; for (let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
    return {id, hash, dataUrl: 'data:'+mimeType+';base64,'+btoa(binary)};
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error('IMAGE_READ_FAILED'));
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('IMAGE_READ_FAILED'));
    reader.readAsDataURL(blob);
  });
  return { id, hash, dataUrl };
}

export async function findCanvasTab(): Promise<chrome.tabs.Tab> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query || !chrome.tabs?.sendMessage) throw new Error('EXTENSION_BACKGROUND_UNAVAILABLE');
  const tabs = await chrome.tabs.query({ url: CANVAS_URL_PATTERNS });
  const tab = tabs.find(item => typeof item.id === 'number' && item.url && CANVAS_URL_PATTERNS.some(pattern => {
    const prefix = pattern.replace('*', '');
    return item.url!.startsWith(prefix);
  }));
  if (!tab?.id) throw new Error('A1_CANVAS_TAB_REQUIRED');
  return tab;
}

export async function callCanvas(tabId: number, operation: string, payload: Record<string, unknown>): Promise<any> {
  const message = { action: 'AIWS_CANVAS_AUTOMATION', payload: { operation, payload } };
  let response: any;
  try {
    response = await sendWithCanvasBridgeRecovery(
      () => chrome.tabs.sendMessage(tabId, message),
      async () => {
        if (!chrome.scripting?.executeScript) throw new Error('CHROME_SCRIPTING_UNAVAILABLE');
        const [state] = await chrome.scripting.executeScript({
          target: { tabId }, world: 'MAIN',
          func: () => String((window as any).__AIWS_BRIDGE_VERSION__ || (window as any).chrome?.tabs?.__aiwsBridgeVersion || ''),
        });
        if (String(state?.result || '') !== '1.6.58') {
          await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', files: ['canvas-bridge-main.js'] });
        }
        await chrome.scripting.executeScript({ target: { tabId }, files: ['canvas-bridge-content.js'] });
      },
    );
  } catch (error: any) {
    throw new Error(`A1_CANVAS_BRIDGE_NOT_CONNECTED|${String(error?.message || error).slice(0, 300)}`);
  }
  if (!response?.success) throw new Error(String(response?.error || 'A1_CANVAS_AUTOMATION_FAILED'));
  return response.result;
}

/** Reconcile durable Agent 2 run states with the A1 branches in the open Canvas project. */
export async function syncCanvasProductRuns(tabId?: number): Promise<{ checked: number; review: number; running: number; needsReconciliation: number }> {
  const canvasTab = tabId ? {id:tabId} : await findCanvasTab();
  const branches = await callCanvas(canvasTab.id!, 'getA1ProductBranches', {}) as Array<{
    catalogItemId?: string; jobId: string; idempotencyKey: string; source: string; sku: string; title: string; productUrl: string;
    batchId: string; provider: 'flow' | 'muse'; state: 'ready' | 'running' | 'completed' | 'needs_reconciliation';
    error?: string; videoDraftUrl?: string; executionHandle?: Record<string, unknown>;
  }>;
  let review = 0, running = 0, needsReconciliation = 0;
  for (const branch of branches) {
    if (!branch.jobId || !branch.source || !branch.sku || !branch.batchId) continue;
    let run = (await pipelineRunStore.createOrGet({
      source: branch.source, sku: branch.sku, batchId: branch.batchId, jobId: branch.jobId,
      idempotencyKey: branch.idempotencyKey || undefined, state: 'SELECTED',
      catalogItemId: branch.catalogItemId, provider: branch.provider, productUrl: branch.productUrl,
    })).run;
    if ((branch.catalogItemId && run.catalogItemId !== branch.catalogItemId)
        || run.provider !== branch.provider
        || (branch.productUrl && run.productUrl !== branch.productUrl)) {
      run = await pipelineRunStore.transition(run.id, run.state, {
        catalogItemId: branch.catalogItemId || run.catalogItemId,
        provider: branch.provider,
        productUrl: branch.productUrl || run.productUrl,
      });
    }
    if (branch.state === 'running') {
      if (run.state === 'SELECTED') run = await pipelineRunStore.transition(run.id, 'QUEUED');
      if (run.state === 'QUEUED') run = await pipelineRunStore.transition(run.id, 'GENERATING');
      running++;
      continue;
    }
    if (branch.state === 'completed') {
      if (run.state === 'RETRYABLE_ERROR' && ['QUEUED', 'GENERATING'].includes(run.resumeState || '')) run = await pipelineRunStore.retry(run.id);
      if (run.state === 'SELECTED') run = await pipelineRunStore.transition(run.id, 'QUEUED');
      if (run.state === 'QUEUED') run = await pipelineRunStore.transition(run.id, 'GENERATING');
      if (run.state === 'GENERATING') {
        run = await pipelineRunStore.transition(run.id, 'REVIEW', {
          videoDraftUrl: branch.videoDraftUrl || run.videoDraftUrl,
          executionHandle: branch.executionHandle as PipelineRun['executionHandle'],
        });
      } else if (run.state === 'RECONCILIATION_REQUIRED') {
        run = await pipelineRunStore.transition(run.id, 'REVIEW', {
          videoDraftUrl: branch.videoDraftUrl || run.videoDraftUrl,
          executionHandle: branch.executionHandle as PipelineRun['executionHandle'],
        });
      }
      if (run.state === 'REVIEW') review++;
      continue;
    }
    if (branch.state === 'needs_reconciliation' && !['FINAL', 'APPROVED', 'WAITING_1080', 'DOWNLOADED_1080', 'LOGO_PROCESSING', 'LOGO_DONE'].includes(run.state)) {
      if (run.state !== 'RECONCILIATION_REQUIRED') {
        await pipelineRunStore.markReconciliationRequired(run.id, {
          code: 'FLOW_JOB_NOT_FOUND', stage: 'GENERATING', retryable: false,
          message: String(branch.error || 'Canvas A1 branch needs manual reconciliation.').slice(0, 500),
        });
      }
      needsReconciliation++;
    }
  }
  return { checked: branches.length, review, running, needsReconciliation };
}

/** Read checked rows, add one copied Canvas node branch per SKU, then run those branches in Canvas. */
export async function runSelectedCatalogProducts(
  token: string,
  options: Agent1RunOptions,
  onProgress?: (message: string) => void,
): Promise<Agent1RunSummary> {
  const canvasTab = await findCanvasTab();
  // Validate the open Canvas project before Apps Script claims selected rows.
  // A blank/wrong project must not leave products queued without a workflow.
  await callCanvas(canvasTab.id!, 'validateProductTemplate', { provider: options.provider });
  const selected = await postToBridge('/catalog/sheet/selected', token, {
    action: 'selected', limit: MAX_SELECTED_PRODUCTS,
    promptVersion: options.promptVersion.trim() || 'a1-product-video-v1',
  });
  const products = Array.isArray(selected.items) ? selected.items as SelectedCatalogProduct[] : [];
  const summary: Agent1RunSummary = {
    selected: products.length, queued: 0, imageFailed: 0,
    pendingRetry: 0, rejected: Array.isArray(selected.rejected) ? selected.rejected.length : 0,
    remaining: Number(selected.remaining || 0),
  };

  const prepared: Array<{ product: SelectedCatalogProduct; imageHash: string; promptVersion: string; pipelineRunId: string }> = [];
  const nodeIdsToRun = new Set<string>();
  for (let index = 0; index < products.length; index++) {
    const product = products[index];
    onProgress?.(`Agent 1: ${index + 1}/${products.length} · ${product.sku} — đang tải ảnh và tạo quy trình trên Canvas…`);
    let pipelineRun: PipelineRun;
    try {
      pipelineRun = (await pipelineRunStore.createOrGet({
      source: product.source, sku: product.sku, batchId: product.batchId,
        jobId: product.jobId, idempotencyKey: product.idempotencyKey,
        state: 'SELECTED', catalogItemId: product.catalogItemId, provider: options.provider,
        productUrl: product.productUrl, imageUrl: product.imageUrl,
        promptVersion: product.promptVersion || options.promptVersion,
      })).run;
    } catch (error: any) {
      summary.pendingRetry++;
      const details = String(error?.message || error).slice(0, 300);
      summary.lastError ||= `${product.sku}: ${details}`;
      onProgress?.(`Agent 1: ${product.sku} chưa ghi được sổ pipeline; giữ nguyên để đối soát (${details}).`);
      continue;
    }
    let media: { id: string; hash: string; dataUrl: string };
    try {
      media = await downloadAndStoreImage(product);
    } catch (error: any) {
      summary.imageFailed++;
      const details = String(error?.message || error).slice(0, 500);
      try {
        await postToBridge('/catalog/sheet/fail', token, {
          action: 'fail', items: [{ catalogItemId: product.catalogItemId, idempotencyKey: product.idempotencyKey, details }],
        });
      } catch (sheetError: any) {
        summary.pendingRetry++;
        onProgress?.(`Agent 1: ${product.sku} ảnh lỗi và chưa ghi được lỗi về Sheet (${String(sheetError?.message || sheetError)}).`);
      }
      continue;
    }
    pipelineRun = await pipelineRunStore.transition(pipelineRun.id, pipelineRun.state, {
      catalogItemId: product.catalogItemId, provider: options.provider,
      imageUrl: product.imageUrl, imageHash: media.hash,
    });

    let canvasResult: any;
    try {
      canvasResult = await callCanvas(canvasTab.id!, 'addProductWorkflow', {
        catalogItemId: product.catalogItemId, source: product.source, sku: product.sku, batchId: product.batchId, title: product.title,
        productUrl: product.productUrl, imageHash: media.hash,
        jobId: product.jobId, idempotencyKey: product.idempotencyKey,
        promptVersion: product.promptVersion || options.promptVersion,
        provider: options.provider, ratio: options.ratio || '9:16',
        imageName: `${product.sku}.${media.dataUrl.startsWith('data:image/jpeg') ? 'jpg' : media.dataUrl.startsWith('data:image/webp') ? 'webp' : 'png'}`,
        imageDataUrl: media.dataUrl,
      });
    } catch (error: any) {
      summary.pendingRetry++;
      const details = String(error?.message || error).slice(0, 500);
      summary.lastError ||= `${product.sku}: ${details}`;
      onProgress?.(`Agent 1: ${product.sku} chưa thêm được quy trình vào Canvas; dòng vẫn giữ nguyên để thử lại (${details}).`);
      continue;
    }
    if (!canvasResult?.branch?.nodeIds?.length) {
      summary.pendingRetry++;
      onProgress?.(`Agent 1: ${product.sku} chưa nhận được danh sách node của Canvas; dòng vẫn được giữ để đối soát.`);
      continue;
    }
    if (canvasResult.branch.executionState === 'needs_reconciliation') {
      if (pipelineRun.state !== 'RECONCILIATION_REQUIRED') await pipelineRunStore.markReconciliationRequired(pipelineRun.id, {
        code: 'FLOW_JOB_NOT_FOUND', stage: 'GENERATING', retryable: false,
        message: 'Canvas đã lưu nhánh nhưng trạng thái provider cần đối soát; không gửi lại để tránh tạo trùng.',
      }).catch(() => {});
      summary.pendingRetry++;
      onProgress?.(`Agent 1: ${product.sku} có node tạo video đang báo lỗi trên Canvas; dừng nhánh để tránh gửi trùng. Hãy đối soát node rồi mới chạy lại.`);
      continue;
    }
    if (canvasResult.branch.executionState === 'ready') {
      if (pipelineRun.state === 'SELECTED') pipelineRun = await pipelineRunStore.transition(pipelineRun.id, 'QUEUED');
      canvasResult.branch.nodeIds.forEach((id: string) => nodeIdsToRun.add(id));
    }
    prepared.push({ product, imageHash: media.hash, promptVersion: product.promptVersion || options.promptVersion, pipelineRunId: pipelineRun.id });
  }

  if (!prepared.length) return summary;
  if (nodeIdsToRun.size) {
    onProgress?.(`Đã tạo ${prepared.length} quy trình. Đang chuyển sang Canvas Web và bấm Run cho ${nodeIdsToRun.size} node…`);
    try {
      await chrome.tabs.update(canvasTab.id!, { active: true });
      const started = await callCanvas(canvasTab.id!, 'startProductBatch', { nodeIds: [...nodeIdsToRun] });
      if (!started?.started) throw new Error('A1_CANVAS_RUN_NOT_STARTED');
      for (const item of prepared) {
        const run = await pipelineRunStore.getById(item.pipelineRunId);
        if (run?.state === 'QUEUED') await pipelineRunStore.transition(run.id, 'GENERATING');
      }
    } catch (error: any) {
      summary.pendingRetry += prepared.length;
      const details = String(error?.message || error).slice(0, 500);
      summary.lastError ||= details;
      for (const item of prepared) {
        const run = await pipelineRunStore.getById(item.pipelineRunId);
        if (run && !['FINAL', 'RECONCILIATION_REQUIRED'].includes(run.state)) {
          await pipelineRunStore.markReconciliationRequired(run.id, {
            code: 'FLOW_SUBMIT_UNKNOWN', stage: 'QUEUED', retryable: false,
            message: `Canvas chưa xác nhận bắt đầu Run: ${details}`,
          }).catch(() => {});
        }
      }
      onProgress?.(`Đã lưu quy trình trên Canvas nhưng chưa xác nhận Run; dòng Sheet được giữ để đối soát (${details}).`);
      return summary;
    }
  }

  for (const item of prepared) {
    summary.queued++;
    try {
      await postToBridge('/catalog/sheet/ack', token, {
        action: 'ack', items: [{
          catalogItemId: item.product.catalogItemId, jobId: item.product.jobId,
          idempotencyKey: item.product.idempotencyKey, imageHash: item.imageHash,
          promptVersion: item.promptVersion,
        }],
      });
    } catch (error: any) {
      summary.pendingRetry++;
      onProgress?.(`Agent 1: ${item.product.sku} đang chạy trên Canvas nhưng Sheet chưa xác nhận; lần sau sẽ đối soát theo cùng Job ID.`);
    }
  }
  if (prepared.length) {
    try { await syncCanvasProductRuns(); }
    catch (error: any) { onProgress?.(`Canvas đang chạy; đồng bộ trạng thái Agent 2 sẽ thực hiện khi bạn bấm làm mới (${String(error?.message || error).slice(0, 180)}).`); }
  }
  return summary;
}
