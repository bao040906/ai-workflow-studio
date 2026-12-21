import { db } from '../../storage/db';
import { normalizeSourceKey } from '../../pipeline/schema';
import type { NormalizedCatalogProduct } from '../../pipeline/catalogSchema';
import { catalogProductKey } from './productIdentity';

const BRIDGE_URL = 'http://127.0.0.1:8765';
const SOURCE_KEY = normalizeSourceKey('dragonnail.com');

async function permissionState(): Promise<'granted' | 'prompt' | 'denied' | 'unknown'> {
  try { return (await navigator.permissions.query({ name: 'loopback-network' } as any)).state; }
  catch { return 'unknown'; }
}

async function bridgeRequest(path: string, token: string, timeoutMs: number): Promise<any> {
  const normalized = token.trim();
  if (!normalized) throw new Error('DRAGON_BRIDGE_TOKEN_REQUIRED');
  let response: Response;
  try {
    response = await fetch(`${BRIDGE_URL}${path}`, {
      method: 'POST', mode: 'cors', headers: { Authorization: `Bearer ${normalized}` },
      signal: AbortSignal.timeout(timeoutMs), targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' });
  } catch (error: any) {
    const state = await permissionState();
    if (state === 'denied') throw new Error('DRAGON_LOOPBACK_ACCESS_DENIED');
    const detail = String(error?.name || 'NetworkError').slice(0, 50);
    throw new Error(`DRAGON_BRIDGE_UNAVAILABLE_${state.toUpperCase()}|${detail}`);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) throw new Error(body.errorCode || 'DRAGON_BRIDGE_REQUEST_FAILED');
  return body.result;
}

export async function testDragonCatalogConnection(token: string): Promise<{
  sourceName: string; productReadable: boolean; storeDomain?: string; productsOnPage?: number; variantsOnPage?: number; endpointHost: string;
}> {
  return bridgeRequest('/dragon/test', token, 60_000);
}

function productKey(source: string, sku: string): string {
  return `product:${encodeURIComponent(source)}:${encodeURIComponent(sku)}`;
}

function markDuplicate(row: NormalizedCatalogProduct): void {
  row.skuMatchStatus = 'duplicate';
  row.productKey = undefined;
  row.selectionEligible = false;
}

type Summary = { sourceName: string; fetched: number; products: number; missingSku: number; latestSyncedAt: number };

async function streamDragon(token: string, onBatch: (rows: NormalizedCatalogProduct[]) => Promise<void>, onProgress?: (count: number) => void): Promise<Summary> {
  if (!token.trim()) throw new Error('DRAGON_BRIDGE_TOKEN_REQUIRED');
  let response: Response;
  try {
    response = await fetch(`${BRIDGE_URL}/dragon/sync`, {
      method: 'POST', mode: 'cors', headers: { Authorization: `Bearer ${token.trim()}` },
      signal: AbortSignal.timeout(21_600_000), targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' });
  } catch (error: any) {
    const state = await permissionState();
    if (state === 'denied') throw new Error('DRAGON_LOOPBACK_ACCESS_DENIED');
    throw new Error(`DRAGON_BRIDGE_UNAVAILABLE_${state.toUpperCase()}|${String(error?.name || 'NetworkError').slice(0, 50)}`);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.errorCode || 'DRAGON_BRIDGE_REQUEST_FAILED');
  }
  if (!response.headers.get('content-type')?.includes('application/x-ndjson')) throw new Error('DRAGON_BRIDGE_STREAMING_UNSUPPORTED');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('DRAGON_BRIDGE_STREAM_UNAVAILABLE');
  const decoder = new TextDecoder();
  let buffer = '';
  let summary: Summary | undefined;
  let received = 0;

  const consume = async (line: string) => {
    if (!line.trim()) return;
    let event: any;
    try { event = JSON.parse(line); } catch { throw new Error('DRAGON_BRIDGE_STREAM_INVALID_JSON'); }
    if (event.type === 'batch' && Array.isArray(event.rows)) {
      await onBatch(event.rows as NormalizedCatalogProduct[]);
      received += event.rows.length;
      onProgress?.(received);
    } else if (event.type === 'done' && event.summary) summary = event.summary as Summary;
    else if (event.type === 'error') throw new Error(event.errorCode || 'DRAGON_BRIDGE_REQUEST_FAILED');
    else throw new Error('DRAGON_BRIDGE_STREAM_INVALID_EVENT');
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
        await consume(line);
        newline = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) await consume(buffer);
  } catch (error: any) {
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') throw new Error('DRAGON_API_SYNC_TIMEOUT');
    if (error instanceof Error && /^DRAGON_/.test(error.message)) throw error;
    throw new Error('DRAGON_BRIDGE_STREAM_INTERRUPTED');
  } finally { reader.releaseLock(); }
  if (!summary || summary.fetched !== received) throw new Error('DRAGON_BRIDGE_STREAM_INCOMPLETE');
  return summary;
}

export async function syncDragonCatalog(token: string, onProgress?: (count: number) => void): Promise<{
  sourceName: string; fetched: number; products: number; eligible: number; missingSku: number; duplicateSku: number; latestSyncedAt: number;
}> {
  type State = { count: number; firstId: string; duplicate: boolean; eligibleCount: number };
  const skuStates = new Map<string, State>();
  const seenIds = new Set<string>();
  const productKeys = new Set<string>();
  const summary = await streamDragon(token, async rows => {
    if (!rows.length || rows.some(row => !row?.id || row.sourceKey !== SOURCE_KEY)) throw new Error('DRAGON_BRIDGE_RESPONSE_INVALID');
    rows.forEach(row => productKeys.add(catalogProductKey(row)));
    await db.transaction('rw', db.catalog_products, async () => {
      const existing = await db.catalog_products.bulkGet(rows.map(row => row.id));
      const pendingById = new Map(rows.map(row => [row.id, row]));
      for (const row of rows) {
        const sku = String(row.skuNormalized || row.sku || '').normalize('NFKC').trim().replace(/\s+/g, '').toUpperCase();
        row.sku = String(row.sku || '').trim();
        row.skuNormalized = sku || undefined;
        if (!sku) { row.skuMatchStatus = 'missing'; row.productKey = undefined; row.selectionEligible = false; continue; }
        const state = skuStates.get(sku);
        if (!state) {
          skuStates.set(sku, { count: 1, firstId: row.id, duplicate: false, eligibleCount: row.status === 'ACTIVE' && row.availableForSale ? 1 : 0 });
          row.skuMatchStatus = 'unique';
          row.productKey = productKey(SOURCE_KEY, sku);
          row.selectionEligible = row.status === 'ACTIVE' && row.availableForSale;
        } else {
          state.count += 1;
          if (row.status === 'ACTIVE' && row.availableForSale) state.eligibleCount += 1;
          if (state.count === 2) {
            state.duplicate = true;
            const firstPending = pendingById.get(state.firstId);
            if (firstPending) markDuplicate(firstPending);
            else {
              const firstPersisted = await db.catalog_products.get(state.firstId);
              if (firstPersisted) { markDuplicate(firstPersisted); await db.catalog_products.put(firstPersisted); }
            }
          }
          markDuplicate(row);
        }
      }
      rows.forEach((row, index) => { row.inLatestSync = existing[index]?.inLatestSync ?? false; });
      await db.catalog_products.bulkPut(rows);
    });
    rows.forEach(row => seenIds.add(row.id));
  }, onProgress);

  await db.transaction('rw', db.catalog_products, async () => {
    await db.catalog_products.where('sourceKey').equals(SOURCE_KEY).modify(row => { row.inLatestSync = seenIds.has(row.id); });
  });
  let eligible = 0;
  let duplicateSku = 0;
  for (const state of skuStates.values()) {
    if (state.duplicate) duplicateSku += state.count;
    else eligible += state.eligibleCount;
  }
  let missingSku = 0;
  await db.catalog_products.where('sourceKey').equals(SOURCE_KEY).and(row => row.inLatestSync).each(row => { if (!row.skuNormalized) missingSku += 1; });
  return { sourceName: summary.sourceName, fetched: summary.fetched, products: productKeys.size, eligible, missingSku, duplicateSku, latestSyncedAt: summary.latestSyncedAt };
}
