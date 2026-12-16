import { db } from '../../storage/db';
import { normalizeSourceKey } from '../../pipeline/schema';
import type { NormalizedCatalogProduct } from '../../pipeline/catalogSchema';
import { catalogProductIdentity, catalogProductKey } from './productIdentity';

const BRIDGE_URL = 'http://127.0.0.1:8765';
const CHUNK_SIZE = 500;

function productRowScore(row: NormalizedCatalogProduct): number {
  return (row.selectionEligible ? 64 : 0)
    + (row.skuMatchStatus === 'unique' ? 32 : 0)
    + (row.imageUrl?.startsWith('https://') ? 16 : 0)
    + (row.availableForSale ? 8 : 0)
    + (row.status === 'ACTIVE' ? 4 : 0)
    + (row.skuNormalized ? 2 : 0);
}

/** Keep one deterministic, usable variant as the representative row for each parent product. */
function oneRowPerProduct(rows: NormalizedCatalogProduct[]): NormalizedCatalogProduct[] {
  const byProduct = new Map<string, NormalizedCatalogProduct>();
  for (const row of rows) {
    const key = catalogProductKey(row);
    const current = byProduct.get(key);
    const score = productRowScore(row);
    const currentScore = current ? productRowScore(current) : -1;
    if (!current || score > currentScore || (score === currentScore
      && `${row.sourceVariantId}\u0000${row.sku}`.localeCompare(`${current.sourceVariantId}\u0000${current.sku}`) < 0)) {
      byProduct.set(key, row);
    }
  }
  return [...byProduct.values()]
    .sort((a, b) => catalogProductKey(a).localeCompare(catalogProductKey(b)))
    .map(row => ({
      ...row,
      // One sheet row represents the parent product, never a separate option.
      id: `catalog-product:${encodeURIComponent(row.sourceKey)}:${encodeURIComponent(catalogProductIdentity(row))}`,
      variantTitle: '',
    }));
}

async function postToBridge(path: string, token: string, body: Record<string, unknown>): Promise<any> {
  if (!token.trim()) throw new Error('CATALOG_BRIDGE_TOKEN_REQUIRED');
  let response: Response;
  try {
    response = await fetch(`${BRIDGE_URL}${path}`, {
      method: 'POST',
      mode: 'cors',
      headers: { Authorization: `Bearer ${token.trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(path.endsWith('/test') ? 30_000 : path.endsWith('/finalize') ? 360_000 : 90_000),
      targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' });
  } catch (error: any) {
    throw new Error(`CATALOG_BRIDGE_UNAVAILABLE|${String(error?.name || 'NetworkError')}: ${String(error?.message || 'Request failed').replace(/[\r\n|]/g, ' ').slice(0, 120)}`);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) {
    const code = /^[A-Z0-9_]+$/.test(String(result?.errorCode || '')) ? String(result.errorCode) : 'CATALOG_SHEET_REQUEST_FAILED';
    const detail = String(result?.errorDetail || '').replace(/[\r\n|]/g, ' ').slice(0, 200);
    const requestId = String(result?.requestId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 48);
    throw new Error(`${code}${detail ? `|${detail}${requestId ? ` · ID ${requestId}` : ''}` : ''}`);
  }
  return result.result || result;
}

async function makeSnapshotId(sourceKey: string, rows: NormalizedCatalogProduct[]): Promise<string> {
  // The source catalog is read from the local IndexedDB snapshot, not Shopify.
  // IDs + syncedAt uniquely identify the imported snapshot and make a retry
  // reuse the same Apps Script staging session after a lost response.
  const fingerprint = `${sourceKey}\n${rows.length}\n${rows.map(row => `${row.id}\t${row.syncedAt}`).join('\n')}`;
  const bytes = new TextEncoder().encode(fingerprint);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
  return `a1_${hex}`;
}

export async function testGoogleSheetBridge(token: string): Promise<{ spreadsheetTitle: string; sheetName: string }> {
  return postToBridge('/catalog/sheet/test', token, { action: 'test' });
}

/** Stage the last locally imported snapshot and commit it idempotently to Sheets. */
export async function syncCatalogToGoogleSheet(
  source: string,
  token: string,
  onProgress?: (done: number, total: number) => void,
): Promise<{ received: number; inserted: number; updated: number; retained: number; sheetName: string; unchanged?: boolean }> {
  const sourceKey = normalizeSourceKey(source);
  const variants = await db.catalog_products.where('sourceKey').equals(sourceKey).and(row => row.inLatestSync).toArray();
  if (!variants.length) throw new Error('CATALOG_SHEET_NO_CURRENT_ROWS');
  const rows = oneRowPerProduct(variants);
  const syncId = await makeSnapshotId(sourceKey, rows);
  const totalChunks = Math.ceil(rows.length / CHUNK_SIZE);

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const batch = rows.slice(chunkIndex * CHUNK_SIZE, (chunkIndex + 1) * CHUNK_SIZE);
    const accepted = await postToBridge('/catalog/sheet/stage', token, {
      action: 'stage', sourceKey, syncId, chunkIndex, totalChunks, rows: batch,
    });
    onProgress?.(Math.min((chunkIndex + 1) * CHUNK_SIZE, rows.length), rows.length);
    // Apps Script remembers the last committed snapshot for this source. An
    // unchanged catalog is already in the Sheet, so don't resend 70k rows.
    if (accepted.alreadyCompleted) break;
    // When retrying an already staged snapshot, the first acknowledgement
    // reports the completed staging cursor. Skip hundreds of redundant posts.
    if (Number(accepted.nextChunk) >= totalChunks) {
      onProgress?.(rows.length, rows.length);
      break;
    }
  }
  // Finalization is resumable on Apps Script so a large catalog can be applied
  // in bounded writes instead of one request that exceeds Google's header wait.
  const finalizeBody = { action: 'finalize', sourceKey, syncId, totalChunks };
  const maxFinalizeCalls = Math.ceil(rows.length / 1000) + 20;
  for (let attempt = 0; attempt < maxFinalizeCalls; attempt++) {
    const result = await postToBridge('/catalog/sheet/finalize', token, finalizeBody);
    if (result?.done !== false) return result;
  }
  throw new Error('CATALOG_SHEET_FINALIZE_LIMIT');
}

export type CatalogSourceSummary = Pick<NormalizedCatalogProduct, 'sourceKey' | 'sourceProductId' | 'sourceVariantId' | 'sku' | 'title'>;
