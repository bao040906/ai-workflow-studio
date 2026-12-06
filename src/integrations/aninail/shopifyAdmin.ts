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

function unavailableError(state: 'granted' | 'prompt' | 'denied' | 'unknown'): Error {
  return new Error(state === 'denied' ? 'ANI_LOOPBACK_ACCESS_DENIED' : `ANI_BRIDGE_UNAVAILABLE_${state.toUpperCase()}`);
}

async function callLocalBridge(path: string, token: string): Promise<any> {
  const normalizedToken = token.trim();
  if (!normalizedToken) throw new Error('ANI_BRIDGE_TOKEN_REQUIRED');

  // A simple request from this document's click handler avoids making the
  // first browser contact an Authorization preflight. It also proves the
  // local process is reachable before attempting the authenticated API call.
  try {
    const health = await fetch(`${BRIDGE_URL}/`, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' });
    if (!health.ok) throw new Error(`HTTP_${health.status}`);
  } catch (error) {
    const state = await getLoopbackPermissionState();
    console.warn('[AniNail bridge] loopback health check failed', { state, name: (error as any)?.name, message: (error as any)?.message });
    throw unavailableError(state);
  }

  let response: Response;
  try {
    // Initiate the loopback request in the extension document's user-click
    // path. Chromium's Local Network Access check can reject the first
    // localhost request when it originates in an MV3 service worker.
    response = await fetch(`${BRIDGE_URL}${path}`, {
      method: 'POST',
      mode: 'cors',
      headers: { Authorization: `Bearer ${normalizedToken}` },
      signal: AbortSignal.timeout(120_000),
      targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' });
  } catch {
    const state = await getLoopbackPermissionState();
    throw unavailableError(state);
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
