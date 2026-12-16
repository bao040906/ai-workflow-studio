export interface FlowWireImage {
  id: string;
  name: string;
  mimeType: string;
  url?: string;
  base64?: string;
  existingName?: string;
}

/** Preserve the requested name when executeScript omits an async result.
 * Callers must still wait until Flow commits the asset to its library. */
export function normalizeFlowUploadResult(result: unknown, fallbackName: string): { name: string } {
  const returnedName =
    result && typeof result === 'object' && 'name' in result && typeof result.name === 'string'
      ? result.name.trim()
      : '';
  const name = returnedName || String(fallbackName || '').trim();
  if (!name) throw Error('FLOW_UPLOAD_RESULT_MISSING');
  return { name };
}

export type FlowReferenceInput =
  | {
      id?: string;
      name?: string;
      existingName?: string;
      url?: string;
      mimeType?: string;
      base64?: string;
      blob?: Blob;
    }
  | string
  | Blob;

export interface FlowTransportContext {
  jobId?: string;
  itemId?: string;
  nodeId?: string;
}

export function isFlowAsbUrl(url?: string): boolean {
  return typeof url === 'string' && /^https:\/\/flow\.google\.com\/asb\//i.test(url.trim());
}

export function canonicalizeFlowMediaUrl(url: string): string {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const cleanPath = parsed.pathname.replace(/=(?:[swh]\d+|s0)[^/]*$/i, '');
    return parsed.origin + cleanPath;
  } catch {
    return trimmed.split(/[?#]/)[0].replace(/=(?:[swh]\d+|s0)[^/]*$/i, '');
  }
}

export function usableFlowAssetName(value?: string): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || isFlowAsbUrl(trimmed) || /^data:/i.test(trimmed)) return '';
  return trimmed;
}

function normalizeMime(mimeType?: string): string {
  return typeof mimeType === 'string' ? mimeType.toLowerCase().split(';')[0].trim() : '';
}

function safeOrigin(url?: string): string | undefined {
  if (!url || /^data:|^blob:/i.test(url)) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

function makeUploadFilename(id: string, rawName: string | undefined, mimeType: string): string {
  const safeId = String(id || 'frame').replace(/[^a-z0-9_-]/gi, '_');
  const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1] || 'png';
  const baseName = String(rawName || 'reference.' + ext).replace(/[^a-z0-9_.-]/gi, '_');
  if (baseName.startsWith(`ai-studio-${safeId}-`)) return baseName;
  return `ai-studio-${safeId}-${crypto.randomUUID()}-${baseName}`;
}

function detectImageMime(bytes: Uint8Array, fallbackMime: string): string {
  const signature = Array.from(bytes.subarray(0, 12));
  const detected =
    signature.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10'
      ? 'image/png'
      : signature[0] === 255 && signature[1] === 216 && signature[2] === 255
      ? 'image/jpeg'
      : String.fromCharCode(...signature.slice(0, 4)) === 'RIFF' &&
        String.fromCharCode(...signature.slice(8, 12)) === 'WEBP'
      ? 'image/webp'
      : undefined;
  return detected || fallbackMime;
}

function looksLikeAuthRedirect(finalUrl?: string): boolean {
  if (!finalUrl) return false;
  try {
    const u = new URL(finalUrl);
    return (
      u.hostname === 'accounts.google.com' ||
      /\/(login|signin|sign-in|auth|oauth|ServiceLogin)\b/i.test(u.pathname)
    );
  } catch {
    return false;
  }
}

export async function encodeFlowImage(
  value: FlowReferenceInput,
  id = 'frame',
  ctx?: FlowTransportContext
): Promise<FlowWireImage> {
  const source: {
    id: string;
    name?: string;
    existingName?: string;
    url?: string;
    mimeType?: string;
    base64?: string;
    blob?: Blob;
  } =
    typeof value === 'string'
      ? { id, url: value }
      : value instanceof Blob
      ? { id, blob: value }
      : { ...value, id: value.id || id };

  // 1. Flow project library /asb/ assets MUST NOT be fetched cross-origin from extension/service worker.
  //    Preserve url + any usable name/existingName so content script resolves & selects from Flow's library.
  if (isFlowAsbUrl(source.url) && !source.blob && !source.base64) {
    const existing = usableFlowAssetName(source.existingName) || usableFlowAssetName(source.name) || undefined;
    console.info('[FlowMediaTransport] Reference resolved as Flow library /asb/ asset', {
      ...ctx,
      refId: source.id,
      sourceKind: 'flow-asb',
      sourceOrigin: safeOrigin(source.url),
      hasExistingName: !!existing,
    });
    return {
      id: source.id,
      name: existing || '',
      ...(existing ? { existingName: existing } : {}),
      url: source.url!.trim(),
      mimeType: normalizeMime(source.mimeType) || 'image/png',
    };
  }

  // 2. Direct data: URL (from local file upload) — decode without network fetch()
  if (typeof source.url === 'string' && /^data:/i.test(source.url) && !source.blob && !source.base64) {
    const dataMatch = source.url.match(/^data:([^;,]+)(;base64)?,(.*)$/is);
    if (!dataMatch) throw Error('FLOW_REFERENCE_INVALID_DATA_URL');
    const dataMime = normalizeMime(dataMatch[1]);
    const isB64 = !!dataMatch[2];
    if (dataMime === 'text/html') {
      throw Error(
        'FLOW_REFERENCE_IS_WEBPAGE: URL returned an HTML page, not an image. Select a local PNG/JPEG/WebP file or use a direct image URL.'
      );
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(dataMime)) {
      throw Error(
        'FLOW_REFERENCE_FORMAT: received ' +
          (dataMime || 'unknown MIME') +
          '. Select a PNG, JPEG or WebP image file.'
      );
    }
    if (isB64) {
      source.base64 = dataMatch[3].trim();
      source.mimeType = dataMime;
    }
  }

  // 3. Base64 payload ready for upload (preserves already-encoded references across Canvas -> Bridge -> Extension).
  if (typeof source.base64 === 'string' && source.base64.length > 0 && !source.blob) {
    const dataPrefixMatch = source.base64.match(/^data:(image\/(?:png|jpeg|webp));base64,/i);
    const mimeType = normalizeMime(source.mimeType) || (dataPrefixMatch ? dataPrefixMatch[1].toLowerCase() : '');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) {
      throw Error(
        'FLOW_REFERENCE_FORMAT: received ' +
          (mimeType || 'unknown MIME') +
          '. Select a PNG, JPEG or WebP image file.'
      );
    }
    const rawBase64 = source.base64.replace(/^data:image\/(?:png|jpeg|webp);base64,/i, '').trim();
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(rawBase64) || rawBase64.length % 4 === 1) {
      throw Error('FLOW_REFERENCE_INVALID_BASE64');
    }
    const padding = rawBase64.endsWith('==') ? 2 : rawBase64.endsWith('=') ? 1 : 0;
    const byteLength = Math.floor((rawBase64.length * 3) / 4) - padding;
    if (byteLength === 0) throw Error('FLOW_REFERENCE_EMPTY_RESPONSE');
    if (byteLength > 10 * 1024 * 1024) {
      throw Error('FLOW_REFERENCE_TOO_LARGE: limit 10 MiB');
    }
    console.info('[FlowMediaTransport] Reference prepared from base64', {
      ...ctx,
      refId: source.id,
      sourceKind: 'base64',
      mimeType,
      bytes: byteLength,
    });
    return {
      id: source.id,
      name: makeUploadFilename(source.id, source.name, mimeType),
      mimeType,
      base64: rawBase64,
      ...(source.url && !source.url.startsWith('data:') ? { url: source.url } : {}),
    };
  }

  // 4. Name-only existing Flow library asset without URL or Blob.
  if (!source.blob && !source.url) {
    const existing = usableFlowAssetName(source.existingName) || usableFlowAssetName(source.name);
    if (existing) {
      return {
        id: source.id,
        name: existing,
        existingName: existing,
        mimeType: normalizeMime(source.mimeType) || 'image/png',
      };
    }
    throw Error('FLOW_REFERENCE_MISSING_BYTES');
  }

  // 5. Local Blob, blob: URL, or external non-Flow URL: fetch with credentials:'omit' and validate strictly.
  let responseStatus: number | undefined;
  let finalUrl: string | undefined = source.url;
  let redirected = false;
  let headerMime = '';

  const blob =
    source.blob ||
    (await fetch(source.url!, { credentials: 'omit' }).then((r) => {
      responseStatus = r.status;
      redirected = !!r.redirected;
      finalUrl = r.url || source.url;
      headerMime = normalizeMime(r.headers?.get?.('content-type') || '');
      if (!r.ok) {
        if (r.status === 401 || r.status === 403 || looksLikeAuthRedirect(finalUrl)) {
          throw Error(
            `FLOW_REFERENCE_AUTH_REQUIRED: HTTP ${r.status} from ${safeOrigin(finalUrl) || 'remote host'}. Select a local PNG/JPEG/WebP file instead of a protected URL.`
          );
        }
        throw Error(`FLOW_REFERENCE_FETCH_FAILED: HTTP ${r.status} from ${safeOrigin(finalUrl) || 'remote host'}`);
      }
      return r.blob();
    }));

  if (!blob) throw Error('FLOW_REFERENCE_MISSING_BYTES');
  if (blob.size === 0) {
    console.warn('[FlowMediaTransport] Empty response', {
      ...ctx,
      refId: source.id,
      sourceOrigin: safeOrigin(source.url),
      status: responseStatus,
      finalOrigin: safeOrigin(finalUrl),
      mimeType: headerMime || normalizeMime(blob.type),
      bytes: 0,
    });
    throw Error('FLOW_REFERENCE_EMPTY_RESPONSE: received 0 bytes from reference source.');
  }
  if (blob.size > 10 * 1024 * 1024) throw Error('FLOW_REFERENCE_TOO_LARGE: limit 10 MiB');

  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const mimeType = detectImageMime(bytes, normalizeMime(blob.type) || headerMime);

  console.info('[FlowMediaTransport] Reference fetched & inspected', {
    ...ctx,
    refId: source.id,
    sourceKind: source.blob ? 'blob' : 'url',
    sourceOrigin: safeOrigin(source.url),
    status: responseStatus,
    redirected,
    finalOrigin: safeOrigin(finalUrl),
    mimeType: mimeType || 'unknown',
    bytes: bytes.length,
  });

  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) {
    const isHtml =
      mimeType === 'text/html' ||
      /^\s*(<!doctype html|<html)/i.test(new TextDecoder().decode(bytes.subarray(0, 256)));
    if (isHtml) {
      if (looksLikeAuthRedirect(finalUrl)) {
        throw Error(
          `FLOW_REFERENCE_AUTH_REQUIRED: URL redirected to a login/auth page at ${safeOrigin(finalUrl) || 'remote host'}. Select a local PNG/JPEG/WebP file or a direct public image URL.`
        );
      }
      throw Error(
        `FLOW_REFERENCE_IS_WEBPAGE: URL returned an HTML page (HTTP ${responseStatus ?? 'N/A'} from ${safeOrigin(finalUrl) || 'source'}), not an image. Select a local PNG/JPEG/WebP file or use a direct image URL.`
      );
    }
    throw Error(
      'FLOW_REFERENCE_FORMAT: received ' +
        (mimeType || 'unknown MIME') +
        '. Select a PNG, JPEG or WebP image file.'
    );
  }
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return {
    id: source.id,
    name: makeUploadFilename(source.id, source.name, mimeType),
    mimeType,
    base64: btoa(binary),
  };
}

/** Read an existing Flow image from Flow's own page origin when it is absent from
 * the current project's library. The returned bytes are uploaded through the
 * ordinary file input; this does not call a private provider endpoint. */
export async function readFlowAsbImageInPage(url: string): Promise<{ base64: string; mimeType: string }> {
  if (location.hostname !== 'flow.google.com') throw Error('FLOW_WRONG_ORIGIN');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'flow.google.com' || !parsed.pathname.startsWith('/asb/')) {
    throw Error('FLOW_REFERENCE_INVALID_ASB_URL');
  }
  const response = await fetch(parsed.href, { credentials: 'include' });
  if (!response.ok || new URL(response.url).hostname !== 'flow.google.com') {
    throw Error('FLOW_REFERENCE_ASB_UNAVAILABLE: image cannot be read from Flow. Re-run the preceding image node.');
  }
  const blob = await response.blob();
  const mimeType = (blob.type || response.headers.get('content-type') || '').split(';')[0].toLowerCase();
  if (!/^image\/(png|jpeg|webp)$/.test(mimeType) || blob.size === 0 || blob.size > 10 * 1024 * 1024) {
    throw Error('FLOW_REFERENCE_ASB_INVALID: expected a nonempty PNG, JPEG or WebP image under 10 MiB.');
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return { base64: btoa(binary), mimeType };
}

export interface FlowFileAttachStatus {
  id: string;
  name: string;
  state: 'waiting_input' | 'dispatched' | 'failed';
  error?: string;
}

/** Read the synchronous upload handshake left by attachFlowFileInPage. */
export function readFlowFileAttachStatusInPage(id: string, clear = false): FlowFileAttachStatus | null {
  if (location.hostname !== 'flow.google.com') throw Error('FLOW_WRONG_ORIGIN');
  const store = (window as any).__AIWS_FLOW_FILE_ATTACH__ as Record<string, FlowFileAttachStatus> | undefined;
  const status = store?.[id] || null;
  if (clear && store && status) delete store[id];
  return status;
}

/** Resolve the exact visible Flow upload control for a trusted CDP pointer click. */
export function getFlowUploadControlPointInPage(): { x: number; y: number; projectPath: string } {
  if (location.hostname !== 'flow.google.com' || !/^\/project\/[\w-]+$/.test(location.pathname)) {
    throw Error('FLOW_UPLOAD_INVALID_PROJECT');
  }
  const label = (el: Element) =>
    (el.querySelector('.sidebar-footer-btn-text')?.textContent ||
      el.querySelector('.upload-text')?.textContent ||
      el.getAttribute('aria-label') ||
      el.textContent ||
      '')
      .trim()
      .replace(/\s+/g, ' ');
  const buttons: HTMLButtonElement[] = [];
  const scan = (root: ParentNode) => {
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('*'))) {
      if (el instanceof HTMLButtonElement) buttons.push(el);
      if (el.shadowRoot) scan(el.shadowRoot);
    }
  };
  scan(document);
  const visible = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
  };
  const upload = buttons.find((button) =>
    visible(button) &&
    !button.disabled &&
    /^(upload media|upload image|tải nội dung nghe nhìn lên)$/i.test(label(button))
  );
  if (!upload) throw Error('FLOW_UPLOAD_CONTROL_NOT_FOUND');
  const rect = upload.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) {
    throw Error('FLOW_UPLOAD_CONTROL_OUT_OF_VIEW');
  }
  const hit = document.elementFromPoint(x, y);
  const root = upload.getRootNode();
  const shadowHost = root instanceof ShadowRoot ? root.host : null;
  if (!hit || (hit !== upload && !upload.contains(hit) && hit !== shadowHost)) {
    throw Error('FLOW_UPLOAD_CONTROL_OBSCURED');
  }
  return { x, y, projectPath: location.pathname };
}

/** Runs only in Flow's page world, through the normal file input change handler.
 * Returns synchronously; the background polls the handshake instead of relying
 * on Chromium to serialize a Promise returned from executeScript.
 */
export function attachFlowFileInPage(file: FlowWireImage, requestId = ''): FlowFileAttachStatus {
  if (location.hostname !== 'flow.google.com') throw Error('FLOW_WRONG_ORIGIN');
  if (!file.base64 || !/^image\/(png|jpeg|webp)$/.test(file.mimeType)) throw Error('FLOW_INVALID_FILE');
  const binary = atob(file.base64);
  if (binary.length > 10 * 1024 * 1024) throw Error('FLOW_FILE_TOO_LARGE');
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const data = new DataTransfer();
  data.items.add(new File([bytes], file.name, { type: file.mimeType }));
  const id = requestId || `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const store = ((window as any).__AIWS_FLOW_FILE_ATTACH__ ||= {}) as Record<string, FlowFileAttachStatus>;
  store[id] = { id, name: file.name, state: 'waiting_input' };
  const label = (el: Element) =>
    (el.querySelector('.sidebar-footer-btn-text')?.textContent ||
      el.querySelector('.upload-text')?.textContent ||
      el.getAttribute('aria-label') ||
      el.textContent ||
      '')
      .trim()
      .replace(/\s+/g, ' ');
  const buttons: HTMLButtonElement[] = [];
  const existingInputs: HTMLInputElement[] = [];
  const scan = (root: ParentNode) => {
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('*'))) {
      if (el instanceof HTMLButtonElement) buttons.push(el);
      if (el instanceof HTMLInputElement && el.type === 'file') existingInputs.push(el);
      if (el.shadowRoot) scan(el.shadowRoot);
    }
  };
  scan(document);
  const visible = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
  };
  const upload = buttons.find((b) =>
    visible(b) && /^(upload media|upload image|tải nội dung nghe nhìn lên)$/i.test(label(b))
  );
  if (!upload) throw Error('FLOW_UPLOAD_CONTROL_NOT_FOUND');
  const proto = HTMLInputElement.prototype;
  const clickDescriptor = Object.getOwnPropertyDescriptor(proto, 'click');
  const originalClick = proto.click;
  const showPickerDescriptor = Object.getOwnPropertyDescriptor(proto, 'showPicker');
  const originalShowPicker = (proto as any).showPicker as ((this: HTMLInputElement) => void) | undefined;
  const canPatchShowPicker = !!originalShowPicker &&
    (!showPickerDescriptor || showPickerDescriptor.configurable || showPickerDescriptor.writable);
  let showPickerPatched = false;
  const documentProto = Document.prototype;
  const createDescriptor = Object.getOwnPropertyDescriptor(documentProto, 'createElement');
  const originalCreate = documentProto.createElement;
  const boundInputs = new Map<HTMLInputElement, EventListener>();
  let finished = false;
  let timer: ReturnType<typeof setTimeout>;

  const cleanup = () => {
    clearTimeout(timer);
    document.removeEventListener('click', onCapturedInputClick, true);
    for (const [input, listener] of boundInputs) input.removeEventListener('click', listener, true);
    if (clickDescriptor) Object.defineProperty(proto, 'click', clickDescriptor);
    else delete (proto as any).click;
    if (showPickerPatched) {
      if (showPickerDescriptor) Object.defineProperty(proto, 'showPicker', showPickerDescriptor);
      else delete (proto as any).showPicker;
    }
    if (createDescriptor) Object.defineProperty(documentProto, 'createElement', createDescriptor);
    else (documentProto as any).createElement = originalCreate;
  };
  const fail = (error: unknown) => {
    if (finished) return;
    finished = true;
    store[id] = { id, name: file.name, state: 'failed', error: error instanceof Error ? error.message : String(error) };
    cleanup();
  };
  const accept = (input: HTMLInputElement) => {
    if (finished || input.type !== 'file') return;
    try {
      input.files = data.files;
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      finished = true;
      store[id] = { id, name: file.name, state: 'dispatched' };
      cleanup();
    } catch (error) {
      fail(error);
    }
  };
  const bindInput = (input: HTMLInputElement) => {
    if (boundInputs.has(input)) return;
    const listener: EventListener = (event) => {
      if (input.type !== 'file' || finished) return;
      event.preventDefault();
      accept(input);
    };
    boundInputs.set(input, listener);
    input.addEventListener('click', listener, true);
  };
  const onCapturedInputClick: EventListener = (event) => {
    const input = event.target;
    if (input instanceof HTMLInputElement && input.type === 'file' && !finished) {
      event.preventDefault();
      accept(input);
    }
  };

  for (const input of existingInputs) bindInput(input);
  // Flow creates its hidden file input only after a real click on the upload
  // button. Once that input exists, use its normal change handler directly;
  // calling the button again from an extension script cannot reopen the
  // browser file picker because it has no transient user activation.
  const reusableInput = existingInputs.find((input) => /\.(?:png|jpe?g|webp)(?:,|$)/i.test(input.accept));
  document.addEventListener('click', onCapturedInputClick, true);
  (documentProto as any).createElement = function (tagName: string, options?: ElementCreationOptions) {
    const element = originalCreate.call(this, tagName, options as any);
    if (String(tagName).toLowerCase() === 'input' && element instanceof HTMLInputElement) bindInput(element);
    return element;
  };
  proto.click = function () {
    if (this.type === 'file' && !finished) accept(this);
    else originalClick.call(this);
  };
  if (canPatchShowPicker) {
    Object.defineProperty(proto, 'showPicker', {
      configurable: showPickerDescriptor?.configurable ?? true,
      enumerable: showPickerDescriptor?.enumerable ?? false,
      writable: showPickerDescriptor?.writable ?? true,
      value: function () {
      if (this.type === 'file' && !finished) accept(this);
      else originalShowPicker.call(this);
      },
    });
    showPickerPatched = true;
  }
  timer = setTimeout(() => fail(Error('FLOW_FILE_INPUT_NOT_CREATED')), 5000);
  try {
    if (reusableInput) accept(reusableInput);
    else upload.click();
  } catch (error) {
    fail(error);
    throw error;
  }
  return { ...store[id] };
}
