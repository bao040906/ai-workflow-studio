import { db } from '../../storage/db';
import { normalizeSourceKey } from '../../pipeline/schema';
import type { NormalizedCatalogProduct } from '../../pipeline/catalogSchema';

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

/** Tests the local companion bridge and its server-side Shopify credentials. */
export async function testAniNailConnection(token: string): Promise<{ shopName: string; storeDomain: string; productReadable: boolean }> {
  return callLocalBridge('/aninail/test', token);
}

/** Loads the normalized Shopify catalog through the local companion, then stores it in IndexedDB. */
export async function syncAniNailCatalog(token: string): Promise<{
  shopName: string; fetched: number; eligible: number; missingSku: number; duplicateSku: number;
  latestSyncedAt: number; sample: Array<Pick<NormalizedCatalogProduct, 'title' | 'variantTitle' | 'sku' | 'skuMatchStatus'>>;
}> {
  const result = await callLocalBridge('/aninail/sync', token);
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
