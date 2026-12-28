// Shared read-only Shopify catalog reader. Credentials are resolved per store, never by mutating process.env.
export function createShopifyCatalog({envPrefix='ANINAIL',sourceKey='aninail.com',errorPrefix='ANI',idPrefix='shopify'}={}){
const API_VERSION = '2026-10';
const SOURCE_KEY = sourceKey;
const PRODUCT_PAGE_SIZE = 25;
const VARIANT_PAGE_SIZE = 100;
const MAX_PRODUCTS = 100_000;
const MAX_VARIANTS = 1_000_000;
const CATALOG_BATCH_SIZE = 200;

function fail(code) { throw new Error(code.replace(/^ANI_/,errorPrefix+'_')); }

function configuration() {
  const domain = String(process.env[envPrefix+'_SHOP_DOMAIN'] || '').trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/\/$/, '');
  const clientId = String(process.env[envPrefix+'_SHOPIFY_CLIENT_ID'] || '').trim();
  const clientSecret = String(process.env[envPrefix+'_SHOPIFY_CLIENT_SECRET'] || '');
  if (!domain || !clientId || !clientSecret) fail('ANI_SHOPIFY_CONFIG_REQUIRED');
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.myshopify\.com$/.test(domain)) fail('ANI_SHOPIFY_DOMAIN_INVALID');
  return { domain, clientId, clientSecret };
}

async function fetchJsonWithTimeout(url, options, timeoutMs = 20_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    // Keep the timeout active until the response body is fully read. The old
    // helper cleared it as soon as headers arrived, so a stalled JSON body
    // could leave the bridge request hanging indefinitely.
    const text = await response.text();
    let body = {};
    try { body = JSON.parse(text); } catch { /* Keep the normal HTTP error mapping. */ }
    return { response, body };
  }
  finally { clearTimeout(timer); }
}

async function getAdminToken(config) {
  let result;
  try {
    result = await fetchJsonWithTimeout(`https://${config.domain}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }),
    });
  } catch (error) {
    if (error?.name === 'AbortError') fail('ANI_SHOPIFY_TOKEN_TIMEOUT');
    fail('ANI_SHOPIFY_TOKEN_NETWORK_ERROR');
  }

  const { response, body } = result;
  if (!response.ok || !body.access_token) {
    if (body.error === 'shop_not_permitted') fail('ANI_SHOPIFY_APP_STORE_ORG_MISMATCH');
    if (body.error === 'invalid_client') fail('ANI_SHOPIFY_CLIENT_CREDENTIALS_INVALID');
    if (response.status === 401 || response.status === 403) fail('ANI_SHOPIFY_CREDENTIALS_REJECTED');
    fail(`ANI_SHOPIFY_TOKEN_HTTP_${response.status || 'FAILED'}`);
  }
  const scopes = String(body.scope || '').split(',').map(value => value.trim()).filter(Boolean);
  if (scopes.length !== 1 || scopes[0] !== 'read_products') fail('ANI_SHOPIFY_SCOPE_MUST_BE_READ_PRODUCTS_ONLY');
  return { token: String(body.access_token), scopes };
}

async function graphql(config, token, query, variables = {}) {
  for (let attempt = 0; ; attempt++) {
    let result;
    try {
      result = await fetchJsonWithTimeout(`https://${config.domain}/admin/api/${API_VERSION}/graphql.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
        body: JSON.stringify({ query, variables }),
      });
    } catch (error) {
      if (error?.name === 'AbortError') fail('ANI_SHOPIFY_API_TIMEOUT');
      if (attempt < 2) { await new Promise(resolve => setTimeout(resolve, 800 * (attempt + 1))); continue; }
      fail('ANI_SHOPIFY_API_NETWORK_ERROR');
    }

    const { response, body } = result;
    if ((response.status === 429 || response.status >= 500) && attempt < 3) {
      const retryAfter = Number(response.headers.get('Retry-After'));
      await new Promise(resolve => setTimeout(resolve, Math.min(15_000, retryAfter > 0 ? retryAfter * 1000 : 1000 * (attempt + 1))));
      continue;
    }
    if (response.status === 401 || response.status === 403) fail('ANI_SHOPIFY_ACCESS_DENIED_CHECK_SCOPES');
    if (!response.ok) fail(`ANI_SHOPIFY_API_HTTP_${response.status}`);
    if (body.errors?.length) {
      const codes = body.errors.map(error => error?.extensions?.code).filter(Boolean);
      if (codes.includes('ACCESS_DENIED')) fail('ANI_SHOPIFY_ACCESS_DENIED_CHECK_SCOPES');
      fail('ANI_SHOPIFY_GRAPHQL_QUERY_FAILED');
    }
    if (!body.data) fail('ANI_SHOPIFY_GRAPHQL_EMPTY_RESPONSE');
    return body.data;
  }
}

const PRODUCT_QUERY = `query AniCatalog($after: String) {
  shop { name myshopifyDomain }
  products(first: ${PRODUCT_PAGE_SIZE}, after: $after) {
    edges { node {
      id handle title productType vendor status updatedAt onlineStoreUrl
      featuredImage { url altText }
      variants(first: 10) {
        edges { node { id title sku price availableForSale selectedOptions { name value } image { url altText } } }
        pageInfo { hasNextPage endCursor }
      }
    } }
    pageInfo { hasNextPage endCursor }
  }
}`;

const VARIANT_QUERY = `query AniVariants($id: ID!, $after: String) {
  product(id: $id) {
    variants(first: ${VARIANT_PAGE_SIZE}, after: $after) {
      edges { node { id title sku price availableForSale selectedOptions { name value } image { url altText } } }
      pageInfo { hasNextPage endCursor }
    }
  }
}`;

function normalizeSku(value) {
  const normalized = String(value || '').normalize('NFKC').trim().replace(/\s+/g, '').toUpperCase();
  return normalized || undefined;
}

function makeProductKey(source, sku) {
  return `product:${encodeURIComponent(source)}:${encodeURIComponent(sku)}`;
}

function normalizeProductVariants(product, variants, syncedAt) {
  return variants.map(variant => {
    const sku = String(variant.sku || '').trim();
    const skuNormalized = normalizeSku(sku);
    return {
      id: `${idPrefix}:${variant.id}`,
      sourceKey: SOURCE_KEY,
      sourceProductId: product.id,
      sourceVariantId: variant.id,
      sourceProductHandle: product.handle,
      title: product.title,
      variantTitle: variant.title === 'Default Title' ? '' : variant.title,
      sku,
      skuNormalized,
      productKey: skuNormalized ? makeProductKey(SOURCE_KEY, skuNormalized) : undefined,
      productUrl: product.onlineStoreUrl || `https://${SOURCE_KEY}/products/${encodeURIComponent(product.handle)}`,
      imageUrl: variant.image?.url || product.featuredImage?.url || undefined,
      imageAlt: variant.image?.altText || product.featuredImage?.altText || undefined,
      vendor: product.vendor || undefined,
      productType: product.productType || undefined,
      status: product.status,
      availableForSale: variant.availableForSale,
      price: variant.price,
      selectedOptions: variant.selectedOptions || [],
      sourceUpdatedAt: product.updatedAt,
      skuMatchStatus: skuNormalized ? 'unique' : 'missing',
      selectionEligible: Boolean(skuNormalized) && product.status === 'ACTIVE' && variant.availableForSale,
      inLatestSync: false,
      syncedAt,
    };
  });
}

async function testConnection() {
  const config = configuration();
  const { token } = await getAdminToken(config);
  const data = await graphql(config, token,
    'query AniConnectionCheck { shop { name myshopifyDomain } products(first: 1) { edges { node { id } } } }');
  return { shopName: data.shop.name, storeDomain: data.shop.myshopifyDomain, productReadable: true };
}

/** Stream bounded NDJSON batches so large stores never need one giant JSON response. */
async function* streamCatalog() {
  const config = configuration();
  const { token } = await getAdminToken(config);
  const latestSyncedAt = Date.now();
  let shop;
  let after = null;
  let productCount = 0;
  let variantCount = 0;
  let missingSku = 0;
  let batch = [];

  do {
    const data = await graphql(config, token, PRODUCT_QUERY, { after });
    shop ||= data.shop;
    const page = data.products;
    for (const edge of page.edges) {
      const product = edge.node;
      productCount += 1;
      if (productCount > MAX_PRODUCTS) fail('ANI_SHOPIFY_CATALOG_LIMIT_EXCEEDED');

      const variants = product.variants.edges.map(edge => edge.node);
      let variantCursor = product.variants.pageInfo.endCursor;
      let hasNextVariantPage = product.variants.pageInfo.hasNextPage;
      while (hasNextVariantPage) {
        if (!variantCursor) fail('ANI_SHOPIFY_CURSOR_MISSING');
        const variantPage = await graphql(config, token, VARIANT_QUERY, { id: product.id, after: variantCursor });
        const connection = variantPage.product?.variants;
        if (!connection) fail('ANI_SHOPIFY_PRODUCT_NOT_FOUND_DURING_SYNC');
        variants.push(...connection.edges.map(edge => edge.node));
        hasNextVariantPage = connection.pageInfo.hasNextPage;
        variantCursor = connection.pageInfo.endCursor;
      }

      variantCount += variants.length;
      if (variantCount > MAX_VARIANTS) fail('ANI_SHOPIFY_VARIANT_LIMIT_EXCEEDED');
      for (const row of normalizeProductVariants(product, variants, latestSyncedAt)) {
        if (!row.skuNormalized) missingSku += 1;
        batch.push(row);
        if (batch.length >= CATALOG_BATCH_SIZE) {
          yield { type: 'batch', rows: batch };
          batch = [];
        }
      }
    }
    if (page.pageInfo.hasNextPage && !page.pageInfo.endCursor) fail('ANI_SHOPIFY_CURSOR_MISSING');
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);

  if (!shop) fail('ANI_SHOPIFY_STORE_UNAVAILABLE');
  if (batch.length) yield { type: 'batch', rows: batch };
  yield { type: 'done', summary: { shopName: shop.name, fetched: variantCount, missingSku, latestSyncedAt } };
}

return { testConnection, streamCatalog };
}
