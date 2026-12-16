import { db } from '../../storage/db';
import { normalizeSourceKey } from '../../pipeline/schema';
import type { NormalizedCatalogProduct } from '../../pipeline/catalogSchema';
import { catalogProductKey } from '../catalog/productIdentity';

const BRIDGE_URL = 'http://127.0.0.1:8765';
const SOURCE_KEY = normalizeSourceKey('aninail.com');

async function getLoopbackPermissionState(): Promise<'granted' | 'prompt' | 'denied' | 'unknown'> {
  try {
    const status = await navigator.permissions.query({ name: 'loopback-network' } as any);
    return status.state;
  } catch {
    // Older Chromium builds do not expose the granular Local Network Access
    // permission name. Keep the user-gesture fetch fallback in that case.
    return 'unknown';
  }
}

function unavailableError(state: 'granted' | 'prompt' | 'denied' | 'unknown', cause: unknown): Error {
  const code = state === 'denied' ? 'ANI_LOOPBACK_ACCESS_DENIED' : `ANI_BRIDGE_UNAVAILABLE_${state.toUpperCase()}`;
  const error = cause as { name?: unknown; message?: unknown } | null;
  const name = String(error?.name || 'NetworkError').slice(0, 48);
  const message = String(error?.message || 'Request failed').replace(/[\r\n|]/g, ' ').slice(0, 140);
  return new Error(`${code}|${name}: ${message}`);
}

async function callLocalBridge(path: string, token: string): Promise<any> {
  const normalizedToken = token.trim();
  if (!normalizedToken) throw new Error('ANI_BRIDGE_TOKEN_REQUIRED');

  let response: Response;
  try {
    // Send the actual authenticated bridge request directly from this
    // extension document's user-click path. A separate health GET used to
    // fail before the API call and hid the browser's useful network error.
    response = await fetch(`${BRIDGE_URL}${path}`, {
      method: 'POST',
      mode: 'cors',
      headers: { Authorization: `Bearer ${normalizedToken}` },
      // A connection test consists of token + one GraphQL request; catalog
      // sync may need many pages, so use a longer but still bounded deadline.
      signal: AbortSignal.timeout(path === '/aninail/test' ? 60_000 : 900_000),
      targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' });
  } catch (error) {
    const state = await getLoopbackPermissionState();
    console.warn('[AniNail bridge] request failed', { state, name: (error as any)?.name, message: (error as any)?.message });
    throw unavailableError(state, error);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) throw new Error(body.errorCode || 'ANI_BRIDGE_REQUEST_FAILED');
  return body.result;
}

function makeProductKey(source: string, sku: string): string {
  return `product:${encodeURIComponent(source)}:${encodeURIComponent(sku)}`;
}

function markDuplicate(row: NormalizedCatalogProduct): void {
  row.skuMatchStatus = 'duplicate';
  row.productKey = undefined;
  row.selectionEligible = false;
}

type CatalogStreamSummary = { shopName: string; fetched: number; missingSku: number; latestSyncedAt: number };

async function streamCatalogFromBridge(
  token: string,
  onBatch: (rows: NormalizedCatalogProduct[]) => Promise<void>,
  onProgress?: (count: number) => void,
): Promise<CatalogStreamSummary> {
  const normalizedToken = token.trim();
  if (!normalizedToken) throw new Error('ANI_BRIDGE_TOKEN_REQUIRED');

  let response: Response;
  try {
    response = await fetch(`${BRIDGE_URL}/aninail/sync`, {
      method: 'POST',
      mode: 'cors',
      headers: { Authorization: `Bearer ${normalizedToken}` },
      // Large stores can take a while; the bridge streams batches as it reads
      // Shopify so the browser never has to buffer one giant response.
      signal: AbortSignal.timeout(21_600_000),
      targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' });
  } catch (error) {
    const state = await getLoopbackPermissionState();
    console.warn('[AniNail bridge] catalog stream request failed', { state, name: (error as any)?.name, message: (error as any)?.message });
    throw unavailableError(state, error);
  }

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.errorCode || 'ANI_BRIDGE_REQUEST_FAILED');
  }
  if (!response.headers.get('content-type')?.includes('application/x-ndjson')) {
    throw new Error('ANI_BRIDGE_STREAMING_NOT_SUPPORTED_RESTART_BRIDGE');
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('ANI_BRIDGE_STREAM_UNAVAILABLE');
  const decoder = new TextDecoder();
  let buffer = '';
  let summary: CatalogStreamSummary | undefined;
  let received = 0;

  const consumeLine = async (line: string) => {
    if (!line.trim()) return;
    let event: any;
    try { event = JSON.parse(line); } catch { throw new Error('ANI_BRIDGE_STREAM_INVALID_JSON'); }
    if (event.type === 'batch' && Array.isArray(event.rows)) {
      await onBatch(event.rows as NormalizedCatalogProduct[]);
      received += event.rows.length;
      onProgress?.(received);
      return;
    }
    if (event.type === 'done' && event.summary) {
      summary = event.summary as CatalogStreamSummary;
      return;
    }
    if (event.type === 'error') throw new Error(event.errorCode || 'ANI_BRIDGE_REQUEST_FAILED');
    throw new Error('ANI_BRIDGE_STREAM_INVALID_EVENT');
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        await consumeLine(line);
        newline = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) await consumeLine(buffer);
  } catch (error: any) {
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') throw new Error('ANI_BRIDGE_SYNC_TIMEOUT');
    if (error instanceof Error && /^ANI_/.test(error.message)) throw error;
    throw new Error('ANI_BRIDGE_STREAM_INTERRUPTED');
  } finally {
    reader.releaseLock();
  }

  if (!summary || summary.fetched !== received) throw new Error('ANI_BRIDGE_STREAM_INCOMPLETE');
  return summary;
}

/** Tests the local companion bridge and its server-side Shopify credentials. */
export async function testAniNailConnection(token: string): Promise<{ shopName: string; storeDomain: string; productReadable: boolean }> {
  return callLocalBridge('/aninail/test', token);
}

/** Loads the normalized Shopify catalog through the local companion, then stores it in IndexedDB. */
export async function syncAniNailCatalog(token: string, onProgress?: (count: number) => void): Promise<{
  shopName: string; fetched: number; products: number; eligible: number; missingSku: number; duplicateSku: number;
  latestSyncedAt: number; sample: Array<Pick<NormalizedCatalogProduct, 'title' | 'variantTitle' | 'sku' | 'skuMatchStatus'>>;
}> {
  type SkuState = { count: number; firstId: string; duplicate: boolean; eligibleCount: number };
  const skuStates = new Map<string, SkuState>();
  const seenIds = new Set<string>();
  const productKeys = new Set<string>();
  const sampleRows: NormalizedCatalogProduct[] = [];

  const bridgeSummary = await streamCatalogFromBridge(token, async rows => {
    if (!rows.length || rows.some(row => !row?.id || row.sourceKey !== SOURCE_KEY)) {
      throw new Error('ANI_BRIDGE_RESPONSE_INVALID');
    }
    rows.forEach(row => productKeys.add(catalogProductKey(row)));
    await db.transaction('rw', db.catalog_products, async () => {
      const existing = await db.catalog_products.bulkGet(rows.map(row => row.id));
      const pendingById = new Map(rows.map(row => [row.id, row]));
      for (const row of rows) {
        if (sampleRows.length < 12) sampleRows.push({ ...row });
        const sku = row.skuNormalized;
        if (!sku) {
          row.skuMatchStatus = 'missing';
          row.productKey = undefined;
          row.selectionEligible = false;
          continue;
        }

        const state = skuStates.get(sku);
        if (!state) {
          skuStates.set(sku, {
            count: 1,
            firstId: row.id,
            duplicate: false,
            eligibleCount: row.status === 'ACTIVE' && row.availableForSale ? 1 : 0,
          });
          row.skuMatchStatus = 'unique';
          row.productKey = makeProductKey(SOURCE_KEY, sku);
          row.selectionEligible = row.status === 'ACTIVE' && row.availableForSale;
          continue;
        }

        state.count += 1;
        if (row.status === 'ACTIVE' && row.availableForSale) state.eligibleCount += 1;
        if (state.count === 2) {
          state.duplicate = true;
          const firstInBatch = pendingById.get(state.firstId);
          if (firstInBatch) markDuplicate(firstInBatch);
          else {
            const firstPersisted = await db.catalog_products.get(state.firstId);
            if (firstPersisted) {
              markDuplicate(firstPersisted);
              await db.catalog_products.put(firstPersisted);
            }
          }
        }
        markDuplicate(row);
      }

      rows.forEach((row, index) => { row.inLatestSync = existing[index]?.inLatestSync ?? false; });
      await db.catalog_products.bulkPut(rows);
    });
    rows.forEach(row => seenIds.add(row.id));
  }, onProgress);

  await db.transaction('rw', db.catalog_products, async () => {
    await db.catalog_products.where('sourceKey').equals(SOURCE_KEY).modify(row => {
      row.inLatestSync = seenIds.has(row.id);
    });
  });

  let eligible = 0;
  let duplicateSku = 0;
  for (const state of skuStates.values()) {
    if (state.duplicate) duplicateSku += state.count;
    else eligible += state.eligibleCount;
  }
  return {
    ...bridgeSummary,
    products: productKeys.size,
    eligible,
    duplicateSku,
    sample: sampleRows.map(row => ({
      title: row.title,
      variantTitle: row.variantTitle,
      sku: row.sku,
      skuMatchStatus: !row.skuNormalized ? 'missing' : skuStates.get(row.skuNormalized)?.duplicate ? 'duplicate' : 'unique',
    })),
  };
}
