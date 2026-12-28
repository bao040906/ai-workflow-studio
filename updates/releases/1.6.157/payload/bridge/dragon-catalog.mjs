import {testDragonShopifyConnection,streamDragonShopifyCatalog} from './dragon-shopify.mjs';
const SOURCE_KEY = 'dragonnail.com';
const CATALOG_BATCH_SIZE = 200;
const MAX_PRODUCTS = 100_000;
const MAX_VARIANTS = 1_000_000;
const MAX_PAGES = 2_000;
const MAX_PAGE_BYTES = 16 * 1024 * 1024;

function fail(code) { throw new Error(code); }

function config() {
  const rawUrl = String(process.env.DRAGON_API_URL || '').trim();
  if (!rawUrl) fail('DRAGON_API_NOT_CONFIGURED');
  let url;
  try { url = new URL(rawUrl); } catch { fail('DRAGON_API_URL_INVALID'); }
  if (url.protocol !== 'https:' || url.username || url.password) fail('DRAGON_API_URL_INVALID');

  const authHeader = String(process.env.DRAGON_API_AUTH_HEADER || 'Authorization').trim();
  const authScheme = String(process.env.DRAGON_API_AUTH_SCHEME ?? 'Bearer').trim();
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(authHeader) || /[\r\n]/.test(authScheme)) fail('DRAGON_API_AUTH_CONFIG_INVALID');
  const pageSize = Number(process.env.DRAGON_API_PAGE_SIZE || 100);
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 500) fail('DRAGON_API_PAGE_SIZE_INVALID');

  return {
    url,
    token: String(process.env.DRAGON_API_TOKEN || '').trim(),
    authHeader,
    authScheme,
    pageParam: String(process.env.DRAGON_API_PAGE_PARAM ?? 'page').trim(),
    limitParam: String(process.env.DRAGON_API_LIMIT_PARAM ?? 'limit').trim(),
    itemsPath: String(process.env.DRAGON_API_ITEMS_PATH || '').trim(),
    nextPath: String(process.env.DRAGON_API_NEXT_PATH || '').trim(),
    pageSize,
  };
}

function dottedValue(value, path) {
  if (!path) return undefined;
  return path.split('.').filter(Boolean).reduce((current, key) => current?.[key], value);
}

function firstValue(...values) {
  return values.find(value => value !== undefined && value !== null && String(value).trim() !== '');
}

function asString(value, fallback = '') {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'object') return fallback;
  return String(value).trim() || fallback;
}

function asBoolean(value, fallback = true) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value > 0;
  return ['1', 'true', 'yes', 'y', 'available', 'active', 'published', 'instock', 'in_stock'].includes(String(value).trim().toLowerCase());
}

function extractItems(payload, settings) {
  const configured = settings.itemsPath ? dottedValue(payload, settings.itemsPath) : undefined;
  const candidates = [
    configured,
    payload,
    payload?.products,
    payload?.items,
    payload?.results,
    payload?.data,
    payload?.data?.products,
    payload?.data?.items,
    payload?.data?.results,
    payload?.result?.products,
    payload?.result?.items,
  ];
  const items = candidates.find(Array.isArray);
  if (items) return items;
  if (payload && typeof payload === 'object' && (payload.id || payload.sku || payload.variants || payload.variations)) return [payload];
  fail('DRAGON_API_PRODUCTS_NOT_FOUND');
}

function safeNextUrl(value, currentUrl) {
  const raw = typeof value === 'string' ? value : value && typeof value === 'object' ? value.href || value.url : '';
  if (!raw || typeof raw !== 'string') return null;
  let next;
  try { next = new URL(raw, currentUrl); } catch { fail('DRAGON_API_PAGINATION_INVALID'); }
  if (next.protocol !== 'https:' || next.origin !== currentUrl.origin || next.username || next.password) fail('DRAGON_API_PAGINATION_INVALID');
  return next;
}

function requestUrl(settings, page) {
  const url = new URL(settings.url);
  if (settings.pageParam) url.searchParams.set(settings.pageParam, String(page));
  if (settings.limitParam) url.searchParams.set(settings.limitParam, String(settings.pageSize));
  return url;
}

async function fetchJson(settings, url) {
  const headers = { Accept: 'application/json' };
  if (settings.token) headers[settings.authHeader] = settings.authScheme ? `${settings.authScheme} ${settings.token}` : settings.token;
  let response;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      response = await fetch(url, { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(45_000) });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') fail('DRAGON_API_TIMEOUT');
      if (attempt < 2) { await new Promise(resolve => setTimeout(resolve, 700 * (attempt + 1))); continue; }
      fail('DRAGON_API_NETWORK_ERROR');
    }
    if ((response.status === 429 || response.status >= 500) && attempt < 2) {
      const retryAfter = Number(response.headers.get('Retry-After'));
      await new Promise(resolve => setTimeout(resolve, Math.min(10_000, retryAfter > 0 ? retryAfter * 1000 : 700 * (attempt + 1))));
      continue;
    }
    break;
  }
  if (response.status === 401 || response.status === 403) fail('DRAGON_API_AUTH_REJECTED');
  if (response.status === 429) fail('DRAGON_API_RATE_LIMITED');
  if (!response.ok) fail(`DRAGON_API_HTTP_${response.status}`);
  const declaredLength = Number(response.headers.get('Content-Length'));
  if (declaredLength > MAX_PAGE_BYTES) fail('DRAGON_API_PAGE_TOO_LARGE');
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_PAGE_BYTES) fail('DRAGON_API_PAGE_TOO_LARGE');
  let payload;
  try { payload = JSON.parse(text); } catch { fail('DRAGON_API_RESPONSE_INVALID_JSON'); }
  return payload;
}

function mediaUrl(value) {
  if (typeof value === 'string') return value.trim();
  return asString(value?.url || value?.src || value?.original || '');
}

function optionsFor(variant, product) {
  const options = firstValue(variant?.selectedOptions, variant?.selected_options, variant?.options, product?.selectedOptions, product?.selected_options);
  if (Array.isArray(options)) return options.map((item, index) => ({
    name: asString(item?.name, `Option ${index + 1}`), value: asString(item?.value || item?.label),
  })).filter(item => item.value);
  const values = variant?.attributes || variant?.variation_attributes || product?.attributes;
  if (Array.isArray(values)) return values.map((item, index) => ({ name: asString(item?.name, `Option ${index + 1}`), value: asString(item?.value || item?.option) })).filter(item => item.value);
  return [1, 2, 3].map(index => ({ name: `Option ${index}`, value: asString(variant?.[`option${index}`] || variant?.[`option_${index}`]) })).filter(item => item.value);
}

function normalizeProduct(product, syncedAt, productIndex) {
  const variants = Array.isArray(product?.variants) ? product.variants
    : Array.isArray(product?.variations) ? product.variations
      : Array.isArray(product?.children) ? product.children : null;
  const entries = variants?.length ? variants : [product];
  const productId = asString(firstValue(product?.sourceProductId, product?.product_id, product?.productId, product?.id, product?.handle), `row-${productIndex}`);
  const title = asString(firstValue(product?.title, product?.name, product?.product_name), 'Untitled product');
  const handle = asString(firstValue(product?.handle, product?.slug, product?.product_handle));
  const productUrl = asString(firstValue(product?.productUrl, product?.product_url, product?.permalink, product?.onlineStoreUrl, product?.url, product?.link));
  const productImage = mediaUrl(firstValue(product?.featuredImage, product?.featured_image, product?.image, product?.images?.[0]));
  const productImageAlt = asString(firstValue(product?.imageAlt, product?.image_alt, product?.featuredImage?.alt, product?.images?.[0]?.alt));
  const rawStatus = asString(firstValue(product?.status, product?.product_status, product?.publication_status));
  const published = firstValue(product?.published, product?.isPublished, product?.published_at);
  const statusValue = rawStatus.toLowerCase();
  const status = !rawStatus ? asBoolean(published, true) ? 'ACTIVE' : 'DRAFT'
    : ['active', 'published', 'publish', 'enabled', 'live', '1'].includes(statusValue) ? 'ACTIVE'
      : ['draft', 'archived', 'inactive', 'disabled', 'unpublished', 'private', 'trash'].includes(statusValue) ? statusValue.toUpperCase()
        : rawStatus.toUpperCase();

  return entries.map((variant, index) => {
    const sku = asString(firstValue(variant?.sku, variant?.variant_sku, product?.sku, product?.variant_sku));
    const id = asString(firstValue(variant?.sourceVariantId, variant?.variant_id, variant?.variation_id, variant?.id), `${productId || 'product'}:${sku || index + 1}`);
    const image = mediaUrl(firstValue(variant?.image, variant?.featuredImage, variant?.featured_image, variant?.images?.[0])) || productImage;
    const availableRaw = firstValue(variant?.availableForSale, variant?.available_for_sale, variant?.available, variant?.in_stock, variant?.stock_status, variant?.is_in_stock, product?.availableForSale, product?.available_for_sale, product?.available, product?.in_stock);
    const stock = firstValue(variant?.stock_quantity, variant?.inventory_quantity, variant?.inventoryQuantity);
    const manageStock = firstValue(variant?.manage_stock, variant?.inventory_management);
    let availableForSale = asBoolean(availableRaw, true);
    if (stock !== undefined && stock !== null && manageStock && Number(stock) <= 0) availableForSale = false;
    const variantTitle = asString(firstValue(variant?.title, variant?.name, variant?.variant_title, variant?.option_title), entries.length > 1 ? `Variant ${index + 1}` : '');
    return {
      id: `dragon:${id}`,
      sourceKey: SOURCE_KEY,
      sourceProductId: productId || `row-${index + 1}`,
      sourceVariantId: id,
      sourceProductHandle: handle,
      title,
      variantTitle: variantTitle === 'Default Title' ? '' : variantTitle,
      sku,
      productUrl,
      imageUrl: image || undefined,
      imageAlt: asString(firstValue(variant?.imageAlt, variant?.image_alt, variant?.image?.alt, productImageAlt)) || undefined,
      vendor: asString(firstValue(product?.vendor, product?.brand, product?.manufacturer)) || undefined,
      productType: asString(firstValue(product?.productType, product?.product_type, product?.type, product?.category)) || undefined,
      status,
      availableForSale,
      price: asString(firstValue(variant?.price, variant?.regular_price, variant?.sale_price, product?.price)) || undefined,
      currencyCode: asString(firstValue(variant?.currencyCode, variant?.currency_code, product?.currency)) || undefined,
      selectedOptions: optionsFor(variant, product),
      sourceUpdatedAt: asString(firstValue(product?.updatedAt, product?.updated_at, product?.modified, variant?.updated_at)) || undefined,
      skuMatchStatus: sku ? 'unique' : 'missing',
      selectionEligible: false,
      inLatestSync: false,
      syncedAt,
    };
  });
}

function nextPage(payload, settings, currentUrl, page, itemCount) {
  const supplied = settings.nextPath ? dottedValue(payload, settings.nextPath) : undefined;
  const raw = firstValue(supplied, payload?.next, payload?.next_page_url, payload?.nextPageUrl, payload?.links?.next, payload?.pagination?.next_url, payload?.pagination?.nextPageUrl, payload?.data?.next);
  if (raw && raw !== true && raw !== false) {
    if (typeof raw === 'number' || /^\d+$/.test(String(raw))) {
      if (!settings.pageParam) fail('DRAGON_API_PAGINATION_INVALID');
      const url = new URL(currentUrl);
      url.searchParams.set(settings.pageParam, String(Number(raw)));
      return url;
    }
    return safeNextUrl(raw, currentUrl);
  }
  if (raw === false) return null;
  const totalPages = Number(firstValue(payload?.total_pages, payload?.totalPages, payload?.pagination?.total_pages, payload?.pagination?.totalPages, payload?.data?.total_pages));
  if (Number.isFinite(totalPages) && totalPages > 0) {
    if (page >= totalPages) return null;
    if (!settings.pageParam) fail('DRAGON_API_PAGINATION_INVALID');
    const url = new URL(currentUrl);
    url.searchParams.set(settings.pageParam, String(page + 1));
    return url;
  }
  if (!settings.pageParam || itemCount < settings.pageSize) return null;
  const url = new URL(currentUrl);
  url.searchParams.set(settings.pageParam, String(page + 1));
  return url;
}

function pageFingerprint(items) {
  return items.map(item => asString(item?.id || item?.sku || item?.handle || item?.slug)).slice(0, 5).join('|') + `:${items.length}`;
}

async function testDragonRestConnection() {
  const settings = config();
  const url = requestUrl(settings, 1);
  const payload = await fetchJson(settings, url);
  const items = extractItems(payload, settings);
  const variantCount = items.reduce((sum, item) => sum + (Array.isArray(item?.variants) ? item.variants.length : Array.isArray(item?.variations) ? item.variations.length : 1), 0);
  return { sourceName: 'Dragon', productReadable: true, productsOnPage: items.length, variantsOnPage: variantCount, endpointHost: settings.url.hostname };
}

/** Streams a generic REST/JSON catalog; credentials stay in the local bridge environment. */
async function* streamDragonRestCatalog() {
  const settings = config();
  const syncedAt = Date.now();
  let url = requestUrl(settings, 1);
  let pageNumber = 1;
  let productCount = 0;
  let variantCount = 0;
  let missingSku = 0;
  let batch = [];
  let previousFingerprint = '';

  while (url) {
    if (pageNumber > MAX_PAGES) fail('DRAGON_API_PAGE_LIMIT_EXCEEDED');
    const payload = await fetchJson(settings, url);
    const items = extractItems(payload, settings);
    const fingerprint = pageFingerprint(items);
    if (pageNumber > 1 && fingerprint === previousFingerprint) fail('DRAGON_API_PAGINATION_NOT_ADVANCING');
    previousFingerprint = fingerprint;
    productCount += items.length;
    if (productCount > MAX_PRODUCTS) fail('DRAGON_API_CATALOG_LIMIT_EXCEEDED');

    for (const [index, product] of items.entries()) {
      for (const row of normalizeProduct(product, syncedAt, productCount - items.length + index + 1)) {
        variantCount += 1;
        if (variantCount > MAX_VARIANTS) fail('DRAGON_API_VARIANT_LIMIT_EXCEEDED');
        if (!row.sku) missingSku += 1;
        batch.push(row);
        if (batch.length >= CATALOG_BATCH_SIZE) {
          yield { type: 'batch', rows: batch };
          batch = [];
        }
      }
    }

    const following = nextPage(payload, settings, url, pageNumber, items.length);
    if (following && following.href === url.href) fail('DRAGON_API_PAGINATION_NOT_ADVANCING');
    url = following;
    pageNumber += 1;
  }

  if (!productCount) fail('DRAGON_API_EMPTY_CATALOG');
  if (batch.length) yield { type: 'batch', rows: batch };
  yield { type: 'done', summary: { sourceName: 'Dragon', fetched: variantCount, products: productCount, missingSku, latestSyncedAt: syncedAt } };
}

// Explicit REST mode preserves existing integrations; Shopify is the default like Ani.
function useRest(){const mode=(process.env.DRAGON_CATALOG_MODE||'shopify').trim().toLowerCase();if(!['rest','shopify'].includes(mode))throw Error('DRAGON_CATALOG_MODE_INVALID');return mode==='rest';}
export async function testDragonCatalogConnection(){return useRest()?testDragonRestConnection():testDragonShopifyConnection();}
export async function* streamDragonCatalog(){
 for await(const event of (useRest()?streamDragonRestCatalog():streamDragonShopifyCatalog())){
  if(event.type==='done')yield {...event,summary:{...event.summary,sourceName:event.summary.sourceName||event.summary.shopName||'Dragon'}};
  else yield event;
 }
}
