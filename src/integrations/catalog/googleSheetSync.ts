import { db } from '../../storage/db';
import { normalizeSourceKey } from '../../pipeline/schema';
import type { NormalizedCatalogProduct } from '../../pipeline/catalogSchema';

const BRIDGE_URL = 'http://127.0.0.1:8765';
const CHUNK_SIZE = 500;

async function postToBridge(path: string, token: string, body: Record<string, unknown>): Promise<any> {
  if (!token.trim()) throw new Error('CATALOG_BRIDGE_TOKEN_REQUIRED');
  let response: Response;
  try {
    response = await fetch(`${BRIDGE_URL}${path}`, {
      method: 'POST',
      mode: 'cors',
      headers: { Authorization: `Bearer ${token.trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(path.endsWith('/test') ? 30_000 : 180_000),
      targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' });
  } catch (error: any) {
    throw new Error(`CATALOG_BRIDGE_UNAVAILABLE|${String(error?.name || 'NetworkError')}: ${String(error?.message || 'Request failed').slice(0, 120)}`);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) throw new Error(result.errorCode || 'CATALOG_SHEET_REQUEST_FAILED');
  return result.result || result;
}

export async function testGoogleSheetBridge(token: string): Promise<{ spreadsheetTitle: string; sheetName: string }> {
  return postToBridge('/catalog/sheet/test', token, { action: 'test' });
}

/** Stage the current source snapshot and commit it atomically to the configured operations Sheet. */
export async function syncCatalogToGoogleSheet(
  source: string,
  token: string,
  onProgress?: (done: number, total: number) => void,
): Promise<{ received: number; inserted: number; updated: number; retained: number; sheetName: string }> {
  const sourceKey = normalizeSourceKey(source);
  const rows = await db.catalog_products.where('sourceKey').equals(sourceKey).and(row => row.inLatestSync).toArray();
  if (!rows.length) throw new Error('CATALOG_SHEET_NO_CURRENT_ROWS');
  const syncId = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `sync-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const totalChunks = Math.ceil(rows.length / CHUNK_SIZE);
  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const batch = rows.slice(chunkIndex * CHUNK_SIZE, (chunkIndex + 1) * CHUNK_SIZE);
    await postToBridge('/catalog/sheet/stage', token, { action: 'stage', sourceKey, syncId, chunkIndex, totalChunks, rows: batch });
    onProgress?.(Math.min((chunkIndex + 1) * CHUNK_SIZE, rows.length), rows.length);
  }
  return postToBridge('/catalog/sheet/finalize', token, { action: 'finalize', sourceKey, syncId, totalChunks });
}

export type CatalogSourceSummary = Pick<NormalizedCatalogProduct, 'sourceKey' | 'sourceProductId' | 'sourceVariantId' | 'sku' | 'title'>;
