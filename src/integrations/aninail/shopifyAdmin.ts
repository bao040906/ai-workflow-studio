import { db } from '../../storage/db';
import { getSettings } from '../../storage/chromeStorage';
import { normalizeSourceKey } from '../../pipeline/schema';
import type { NormalizedCatalogProduct } from '../../pipeline/catalogSchema';

const BRIDGE_URL = 'http://127.0.0.1:8765';
const SOURCE_KEY = normalizeSourceKey('aninail.com');

async function callLocalBridge(path: string): Promise<any> {
  const settings = await getSettings();
  const token = settings.aninailBridge?.token?.trim();
  if (!token) throw new Error('ANI_BRIDGE_TOKEN_REQUIRED');

  let response: Response;
  try {
    response = await fetch(`${BRIDGE_URL}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new Error('ANI_BRIDGE_UNAVAILABLE');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) throw new Error(body.errorCode || 'ANI_BRIDGE_REQUEST_FAILED');
  return body.result;
}

/** Tests the local companion bridge and its server-side Shopify credentials. */
export async function testAniNailConnection(): Promise<{ shopName: string; storeDomain: string; productReadable: boolean }> {
  return callLocalBridge('/aninail/test');
}

/** Loads the normalized Shopify catalog through the local companion, then stores it in IndexedDB. */
export async function syncAniNailCatalog(): Promise<{
  shopName: string; fetched: number; eligible: number; missingSku: number; duplicateSku: number;
  latestSyncedAt: number; sample: Array<Pick<NormalizedCatalogProduct, 'title' | 'variantTitle' | 'sku' | 'skuMatchStatus'>>;
}> {
  const result = await callLocalBridge('/aninail/sync');
  const rows = result.rows as NormalizedCatalogProduct[];
  if (!Array.isArray(rows)) throw new Error('ANI_BRIDGE_RESPONSE_INVALID');
  await db.transaction('rw', db.catalog_products, async () => {
    const oldRows = await db.catalog_products.where('sourceKey').equals(SOURCE_KEY).toArray();
    for (const row of oldRows) {
      if (row.inLatestSync) await db.catalog_products.update(row.id, { inLatestSync: false });
    }
    if (rows.length) await db.catalog_products.bulkPut(rows);
  });
  const { rows: _rows, ...summary } = result;
  return summary;
}
