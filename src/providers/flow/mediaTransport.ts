export interface FlowWireImage {
  id: string;
  name: string;
  mimeType: string;
  url?: string;
  base64?: string;
  existingName?: string;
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

/**
 * Keep URL-backed media small while passing it from the extension worker to the
 * Flow tab. The worker fetches and validates the URL only when the Flow picker
 * is open, immediately before attaching the actual File. Sending a generated
 * filename/base64 pair through tab messaging caused Flow to search for a name
 * even when the page had never received the image bytes.
 */
export async function prepareFlowImageForTab(
  value: FlowReferenceInput,
  id = 'frame',
  ctx?: FlowTransportContext
): Promise<FlowWireImage> {
  const source =
    typeof value === 'string'
      ? { id, url: value }
      : value instanceof Blob
      ? undefined
      : { ...value, id: value.id || id };

  // Local reference nodes store the selected file as a data URL. Decode it
  // before tab messaging so the upload has a unique, searchable filename even
  // when the injected file-input callback returns no receipt.
  if (source?.url && /^data:/i.test(source.url) && !source.blob) {
    return encodeFlowImage(value, id, ctx);
  }

  if (source?.url && !source.blob) {
    return {
      id: source.id,
      name: source.name || '',
      mimeType: normalizeMime(source.mimeType) || 'image/png',
      ...(source.existingName ? { existingName: source.existingName } : {}),
      url: source.url,
    };
  }

  // Blob-only references cannot cross Chrome tab messaging as a File. Convert
  // them to validated bytes here; remote URLs stay deferred above.
  return encodeFlowImage(value, id, ctx);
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

/** Runs only in Flow's page world, through the normal file input change handler.
 * Handles the detached <input type=file> used by upload buttons. Never calls provider APIs.
 */
export async function attachFlowFileInPage(file: FlowWireImage): Promise<{ name: string }> {
  if (location.hostname !== 'flow.google.com') throw Error('FLOW_WRONG_ORIGIN');
  if (!file.base64 || !/^image\/(png|jpeg|webp)$/.test(file.mimeType)) throw Error('FLOW_INVALID_FILE');
  const binary = atob(file.base64);
  if (binary.length > 10 * 1024 * 1024) throw Error('FLOW_FILE_TOO_LARGE');
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const data = new DataTransfer();
  data.items.add(new File([bytes], file.name, { type: file.mimeType }));
  const label = (el: Element) =>
    (el.querySelector('.sidebar-footer-btn-text, .upload-text')?.textContent || el.getAttribute('aria-label') || el.textContent || '')
      .trim()
      .replace(/\s+/g, ' ');
  const upload = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    !b.hidden && b.getAttribute('aria-hidden') !== 'true' &&
    /^(upload media|upload image|tải nội dung nghe nhìn lên)$/i.test(label(b))
  );
  if (!upload) throw Error('FLOW_UPLOAD_CONTROL_NOT_FOUND');
  return new Promise((resolve, reject) => {
    const proto = HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'click');
    const original = proto.click;
    let finished = false;
    const restore = () => {
      clearTimeout(timer);
      if (descriptor) Object.defineProperty(proto, 'click', descriptor);
      else delete (proto as any).click;
    };
    const accept = (input: HTMLInputElement) => {
      if (finished) return;
      finished = true;
      restore();
      try {
        input.files = data.files;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        resolve({ name: file.name });
      } catch (e) {
        reject(e);
      }
    };
    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        restore();
        reject(Error('FLOW_FILE_INPUT_NOT_CREATED'));
      }
    }, 5000);
    proto.click = function () {
      if (this.type === 'file' && !finished) accept(this);
      else original.call(this);
    };
    try {
      upload.click();
    } catch (e) {
      finished = true;
      restore();
      reject(e);
    }
  });
}
