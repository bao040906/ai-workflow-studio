import { db } from '../../storage/db';
import { normalizeSku, normalizeSourceKey } from '../../pipeline/schema';
import type { NormalizedCatalogProduct } from '../../pipeline/catalogSchema';

type RawProduct = Record<string, any>;

function first(record: RawProduct, names: string[], fallback = ''): string {
  for (const name of names) {
    const value = record[name];
    if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
  }
  return fallback;
}

function truthy(value: unknown, fallback = true): boolean {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  return ['1', 'true', 'yes', 'y', 'available', 'active', 'published'].includes(String(value).trim().toLowerCase());
}

function hashId(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
}

function parseCsv(source: string): RawProduct[] {
  source = source.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"' && quoted && source[i + 1] === '"') { cell += '"'; i++; }
    else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { row.push(cell); cell = ''; }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const headers = (rows.shift() || []).map((header, i) => (header.trim() || `column_${i + 1}`).toLowerCase().replace(/[\s-]+/g, '_'));
  return rows.filter(values => values.some(value => value.trim())).map(values => Object.fromEntries(headers.map((header, i) => [header, values[i] ?? ''])));
}

function flattenProducts(input: unknown): RawProduct[] {
  const outer = Array.isArray(input) ? input
    : Array.isArray((input as any)?.products) ? (input as any).products
      : Array.isArray((input as any)?.items) ? (input as any).items
        : Array.isArray((input as any)?.data) ? (input as any).data
          : null;
  if (!outer) throw new Error('DRAGON_IMPORT_EXPECTS_ARRAY');
  return outer.flatMap((product: RawProduct) => {
    const variants = Array.isArray(product?.variants) ? product.variants : null;
    if (!variants) return [product];
    return variants.map((variant: RawProduct) => ({
      ...product,
      ...variant,
      product_id: first(product, ['product_id', 'productId', 'id'], ''),
      product_handle: first(product, ['product_handle', 'handle'], ''),
      product_title: first(product, ['product_title', 'title', 'name'], ''),
      product_url: first(product, ['product_url', 'url', 'onlineStoreUrl'], ''),
      image_url: variant.image?.src || variant.imageUrl || variant.image_url || product.image?.src || product.imageUrl || product.images?.[0]?.src || product.images?.[0]?.url || '',
    }));
  });
}

function normalizeRows(input: unknown, source: string): NormalizedCatalogProduct[] {
  const sourceKey = normalizeSourceKey(source);
  const now = Date.now();
  const rows = flattenProducts(input).map((record, index): NormalizedCatalogProduct => {
    const sourceProductId = first(record, ['sourceProductId', 'product_id', 'productId', 'parent_id', 'product_identifier', 'id'], `row-${index + 1}`);
    const title = first(record, ['product_title', 'title', 'name', 'product_name'], 'Untitled product');
    const variantTitle = first(record, ['variant_title', 'variantTitle', 'option_title', 'variant'], 'Default');
    const sku = first(record, ['sku', 'variant_sku', 'item_sku', 'variant_sku_code']);
    let skuNormalized: string | undefined;
    try { if (sku) skuNormalized = normalizeSku(sku); } catch { /* malformed SKU stays visible for review */ }
    const explicitVariantId = first(record, ['sourceVariantId', 'variant_id', 'variantId']);
    const recordId = first(record, ['id']);
    const sourceVariantId = explicitVariantId || (recordId && recordId !== sourceProductId ? recordId : `${sourceProductId}:${skuNormalized || variantTitle}`);
    const sourceProductHandle = first(record, ['product_handle', 'handle', 'slug'], '');
    const productUrl = first(record, ['product_url', 'url', 'onlineStoreUrl', 'link', 'product_link'], sourceProductHandle ? `https://${sourceKey}/products/${sourceProductHandle}` : '');
    const imageUrl = first(record, ['image_url', 'imageUrl', 'image_src', 'variant_image', 'featured_image', 'featuredImage'], record.image?.src || record.image?.url || '');
    const optionsRaw = record.selectedOptions || record.selected_options || record.options;
    const selectedOptions = Array.isArray(optionsRaw)
      ? optionsRaw.map((option: any, optionIndex: number) => ({ name: String(option?.name || `Option ${optionIndex + 1}`), value: String(option?.value || '') })).filter(option => option.value)
      : [1, 2, 3].flatMap(i => {
        const value = first(record, [`option${i}`, `option_${i}`, `option${i}_value`]);
        return value ? [{ name: first(record, [`option${i}_name`, `option_${i}_name`], `Option ${i}`), value }] : [];
      });
    const published = first(record, ['published', 'published_at']);
    const status = first(record, ['status', 'product_status', 'publication_status'], published && ['false', 'no', '0'].includes(published.toLowerCase()) ? 'DRAFT' : 'ACTIVE').toUpperCase();
    const availableForSale = truthy(record.availableForSale ?? record.available_for_sale ?? record.available ?? record.in_stock, true);
    const stablePart = sourceVariantId || `${sourceProductId}:${skuNormalized || ''}:${variantTitle}:${index}`;
    const id = `catalog:${encodeURIComponent(sourceKey)}:${encodeURIComponent(stablePart)}`;
    return {
      id: id.length <= 500 ? id : `catalog:${encodeURIComponent(sourceKey)}:${hashId(id)}`,
      sourceKey,
      sourceProductId,
      sourceVariantId,
      sourceProductHandle,
      title,
      variantTitle,
      sku,
      skuNormalized,
      productUrl,
      imageUrl: imageUrl || undefined,
      imageAlt: first(record, ['image_alt', 'imageAlt', 'alt'], '') || undefined,
      vendor: first(record, ['vendor', 'brand'], '') || undefined,
      productType: first(record, ['product_type', 'productType', 'type', 'category'], '') || undefined,
      status,
      availableForSale,
      price: first(record, ['price', 'variant_price', 'amount'], '') || undefined,
      currencyCode: first(record, ['currencyCode', 'currency_code', 'currency'], '') || undefined,
      selectedOptions,
      sourceUpdatedAt: first(record, ['sourceUpdatedAt', 'updated_at', 'updatedAt'], '') || undefined,
      skuMatchStatus: skuNormalized ? 'unique' : 'missing',
      selectionEligible: false,
      inLatestSync: true,
      syncedAt: now,
    };
  });

  const skuGroups = new Map<string, NormalizedCatalogProduct[]>();
  for (const row of rows) {
    if (!row.skuNormalized) continue;
    const group = skuGroups.get(row.skuNormalized) || [];
    group.push(row);
    skuGroups.set(row.skuNormalized, group);
  }
  for (const row of rows) {
    row.skuMatchStatus = !row.skuNormalized ? 'missing' : (skuGroups.get(row.skuNormalized)?.length || 0) > 1 ? 'duplicate' : 'unique';
    row.productKey = row.skuMatchStatus === 'unique' ? `product:${encodeURIComponent(sourceKey)}:${encodeURIComponent(row.skuNormalized!)}` : undefined;
    row.selectionEligible = row.skuMatchStatus === 'unique' && row.status === 'ACTIVE' && row.availableForSale;
  }
  return rows;
}

/** Import a Dragon catalog export as a complete snapshot using the shared catalog contract. */
export async function importDragonCatalog(file: File): Promise<{
  fetched: number; eligible: number; missingSku: number; duplicateSku: number; latestSyncedAt: number;
}> {
  const sourceKey = normalizeSourceKey('dragonnail.com');
  const text = await file.text();
  let input: unknown;
  try {
    input = file.name.toLowerCase().endsWith('.csv') ? parseCsv(text) : JSON.parse(text);
  } catch {
    throw new Error('DRAGON_IMPORT_INVALID_FILE');
  }
  const rows = normalizeRows(input, sourceKey);
  if (!rows.length) throw new Error('DRAGON_IMPORT_EMPTY');
  await db.transaction('rw', db.catalog_products, async () => {
    await db.catalog_products.where('sourceKey').equals(sourceKey).modify(row => { row.inLatestSync = false; });
    await db.catalog_products.bulkPut(rows);
  });
  return {
    fetched: rows.length,
    eligible: rows.filter(row => row.selectionEligible).length,
    missingSku: rows.filter(row => row.skuMatchStatus === 'missing').length,
    duplicateSku: rows.filter(row => row.skuMatchStatus === 'duplicate').length,
    latestSyncedAt: rows[0]?.syncedAt || Date.now(),
  };
}
