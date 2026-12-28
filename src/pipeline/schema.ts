/** Stable contract shared by the product-sync agent, Canvas, and export agent. */
export const PIPELINE_STATES = [
  'SCANNED', 'READY', 'SELECTED', 'QUEUED', 'GENERATING', 'REVIEW', 'APPROVED',
  'WAITING_1080', 'DOWNLOADED_1080', 'LOGO_PROCESSING', 'LOGO_DONE', 'FINAL',
  'REJECTED', 'RETRYABLE_ERROR', 'RECONCILIATION_REQUIRED', 'IMAGE_UPDATE_REQUIRED',
] as const;

export type PipelineState = (typeof PIPELINE_STATES)[number];
export type ApprovalState = 'pending' | 'approved' | 'redo' | 'rejected';

export const PIPELINE_STATE_LABELS: Record<PipelineState, string> = {
  SCANNED: 'Mới quét', READY: 'Sẵn sàng', SELECTED: 'Đã chọn', QUEUED: 'Đang xếp hàng',
  GENERATING: 'Đang tạo', REVIEW: 'Chờ duyệt', APPROVED: 'Đã duyệt',
  WAITING_1080: 'Chờ 1080p', DOWNLOADED_1080: 'Đã tải 1080p',
  LOGO_PROCESSING: 'Đang chèn logo', LOGO_DONE: 'Đã chèn logo', FINAL: 'Hoàn tất',
  REJECTED: 'Không duyệt', RETRYABLE_ERROR: 'Lỗi - thử lại an toàn', RECONCILIATION_REQUIRED: 'Cần đối soát',
  IMAGE_UPDATE_REQUIRED: 'Cần cập nhật ảnh',
};

export const PIPELINE_TRANSITIONS: Record<PipelineState, readonly PipelineState[]> = {
  SCANNED: ['READY', 'IMAGE_UPDATE_REQUIRED'],
  READY: ['SELECTED', 'IMAGE_UPDATE_REQUIRED'],
  SELECTED: ['QUEUED', 'READY', 'IMAGE_UPDATE_REQUIRED'],
  QUEUED: ['GENERATING', 'RETRYABLE_ERROR', 'RECONCILIATION_REQUIRED'],
  GENERATING: ['REVIEW', 'RETRYABLE_ERROR', 'RECONCILIATION_REQUIRED'],
  REVIEW: ['APPROVED', 'REJECTED', 'QUEUED', 'IMAGE_UPDATE_REQUIRED'],
  APPROVED: ['WAITING_1080'],
  WAITING_1080: ['DOWNLOADED_1080', 'RETRYABLE_ERROR', 'RECONCILIATION_REQUIRED'],
  DOWNLOADED_1080: ['LOGO_PROCESSING', 'RETRYABLE_ERROR'],
  LOGO_PROCESSING: ['LOGO_DONE', 'RETRYABLE_ERROR', 'RECONCILIATION_REQUIRED'],
  LOGO_DONE: ['FINAL', 'RETRYABLE_ERROR'],
  FINAL: [],
  REJECTED: [],
  RETRYABLE_ERROR: ['QUEUED', 'GENERATING', 'WAITING_1080', 'DOWNLOADED_1080', 'LOGO_PROCESSING', 'LOGO_DONE'],
  RECONCILIATION_REQUIRED: ['QUEUED', 'GENERATING', 'REVIEW', 'WAITING_1080', 'DOWNLOADED_1080', 'LOGO_PROCESSING', 'LOGO_DONE', 'FINAL'],
  IMAGE_UPDATE_REQUIRED: ['READY'],
};

export const PIPELINE_ERROR_CODES = [
  'SOURCE_UNAVAILABLE', 'SKU_MISSING', 'SKU_CONFLICT', 'IMAGE_INVALID',
  'FLOW_SUBMIT_UNKNOWN', 'FLOW_JOB_NOT_FOUND', 'FLOW_EXPORT_NOT_READY',
  'DOWNLOAD_FAILED', 'VIDEO_VERIFY_FAILED', 'LOGO_PROCESS_FAILED', 'OUTPUT_WRITE_FAILED', 'UNKNOWN',
] as const;
export type PipelineErrorCode = (typeof PIPELINE_ERROR_CODES)[number];

export interface PipelineError {
  code: PipelineErrorCode;
  stage: PipelineState;
  message: string;
  retryable: boolean;
  occurredAt: number;
}

export interface PipelineRun {
  id: string;
  sourceKey: string;
  sku: string;
  productKey: string;
  /** Present until FINAL; unique index acts as a durable active-product lock. */
  activeProductKey?: string;
  fileAgentClosedAt?: number;
  batchId: string;
  jobId: string;
  idempotencyKey: string;
  provider?: 'flow' | 'muse';
  catalogItemId?: string;
  state: PipelineState;
  approvalState: ApprovalState;
  resumeState?: PipelineState;
  productUrl?: string;
  imageUrl?: string;
  imageHash?: string;
  videoDraftUrl?: string;
  /** Flow snapshot handle retained until A2 exports the approved 1080p file. */
  executionHandle?: {
    tabId: number;
    projectId?: string;
    jobId?: string;
    itemId?: string;
    resultIdentifier: string;
    [key: string]: unknown;
  };
  video1080Path?: string;
  outputDirectory?: string;
  finalPath?: string;
  promptVersion?: string;
  lastError?: PipelineError;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface CreatePipelineRunInput {
  source: string;
  sku: string;
  batchId: string;
  provider?: 'flow' | 'muse';
  catalogItemId?: string;
  /** Stable IDs assigned by the Sheet so retries after a lost response reuse the same job. */
  jobId?: string;
  idempotencyKey?: string;
  state?: PipelineState;
  productUrl?: string;
  imageUrl?: string;
  imageHash?: string;
  promptVersion?: string;
}

export type PipelineRunPatch = Partial<Pick<PipelineRun,
  'approvalState' | 'catalogItemId' | 'productUrl' | 'imageUrl' | 'imageHash' | 'videoDraftUrl' |
  'executionHandle' | 'video1080Path' | 'outputDirectory' | 'finalPath' | 'promptVersion' | 'provider'>>;

export function normalizeSourceKey(source: string): string {
  const value = source.normalize('NFKC').trim();
  if (!value) throw new Error('PIPELINE_SOURCE_REQUIRED');
  try {
    const url = new URL(value.includes('://') ? value : `https://${value}`);
    return url.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  }
}

export function normalizeSku(sku: string): string {
  const value = sku.normalize('NFKC').trim().replace(/\s+/g, '').toUpperCase();
  if (!value) throw new Error('PIPELINE_SKU_REQUIRED');
  return value;
}

export function makeProductKey(source: string, sku: string): string {
  return `product:${encodeURIComponent(normalizeSourceKey(source))}:${encodeURIComponent(normalizeSku(sku))}`;
}

export function makeIdempotencyKey(source: string, sku: string, batchId: string): string {
  const batch = batchId.normalize('NFKC').trim();
  if (!batch) throw new Error('PIPELINE_BATCH_ID_REQUIRED');
  return `${makeProductKey(source, sku)}:batch:${encodeURIComponent(batch)}`;
}

export function canTransitionPipelineState(from: PipelineState, to: PipelineState): boolean {
  return from === to || PIPELINE_TRANSITIONS[from].includes(to);
}

export function isPipelineState(value: string): value is PipelineState {
  return (PIPELINE_STATES as readonly string[]).includes(value);
}
