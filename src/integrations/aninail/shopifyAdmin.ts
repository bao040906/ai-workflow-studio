import { db } from '../../storage/db';
import { makeProductKey, normalizeSku, normalizeSourceKey } from '../../pipeline/schema';
import type { NormalizedCatalogProduct } from '../../pipeline/catalogSchema';
import { getSettings } from '../../storage/chromeStorage';

const API_VERSION = '2026-10';
const SOURCE_KEY = normalizeSourceKey('aninail.com');
const PAGE_SIZE = 25;
const VARIANT_PAGE_SIZE = 100;
const MAX_PRODUCTS = 25_000;
const MAX_VARIANTS = 50_000;

interface ShopifyCredentials {
  storeDomain: string;
  clientId: string;
  clientSecret: string;
}

interface ShopifyVariant {
  id: string;
  title: string;
  sku: string | null;
  price: string;
  availableForSale: boolean;
  selectedOptions: Array<{ name: string; value: string }>;
  image: { url: string; altText: string | null } | null;
}

interface ShopifyProduct {
  id: string;
  handle: string;
  title: string;
  productType: string;
  vendor: string;
  status: string;
  updatedAt: string;
  onlineStoreUrl: string | null;
  featuredImage: { url: string; altText: string | null } | null;
  variants: {
    edges: Array<{ node: ShopifyVariant }>;
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

const PRODUCT_QUERY = `query AniCatalog($after: String) {
  shop { name myshopifyDomain }
  products(first: ${PAGE_SIZE}, after: $after) {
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

function normalizeDomain(value: string): string {
  const domain = value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.myshopify\.com$/.test(domain)) {
    throw new Error('ANI_SHOPIFY_DOMAIN_INVALID');
  }
  return domain;
}

async function withTimeout<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try { return await work(controller.signal); }
  finally { clearTimeout(timer); }
}

async function getAdminToken(input: ShopifyCredentials): Promise<{ accessToken: string; scopes: string[] }> {
  const domain = normalizeDomain(input.storeDomain);
  if (!input.clientId.trim() || !input.clientSecret.trim()) throw new Error('ANI_SHOPIFY_CREDENTIALS_REQUIRED');

  let response: Response;
  try {
    response = await withTimeout(signal => fetch(`https://${domain}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: input.clientId.trim(),
        client_secret: input.clientSecret,
      }),
      signal,
    }));
  } catch (error: any) {
    if (error?.name === 'AbortError') throw new Error('ANI_SHOPIFY_TOKEN_TIMEOUT');
    throw new Error('ANI_SHOPIFY_TOKEN_NETWORK_ERROR');
  }

  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) {
    if (body.error === 'shop_not_permitted') throw new Error('ANI_SHOPIFY_APP_STORE_ORG_MISMATCH');
    if (body.error === 'invalid_client') throw new Error('ANI_SHOPIFY_CLIENT_CREDENTIALS_INVALID');
    if (response.status === 401 || response.status === 403) throw new Error('ANI_SHOPIFY_CREDENTIALS_REJECTED');
    throw new Error(`ANI_SHOPIFY_TOKEN_HTTP_${response.status || 'FAILED'}`);
  }
  const scopes = String(body.scope || '').split(',').map((scope: string) => scope.trim());
  if (scopes.length !== 1 || scopes[0] !== 'read_products') {
    throw new Error('ANI_SHOPIFY_SCOPE_MUST_BE_READ_PRODUCTS_ONLY');
  }
  return { accessToken: String(body.access_token), scopes };
}

async function graphql<T>(input: ShopifyCredentials, token: string, query: string, variables: Record<string, unknown>): Promise<T> {
  const domain = normalizeDomain(input.storeDomain);
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await withTimeout(signal => fetch(`https://${domain}/admin/api/${API_VERSION}/graphql.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
        body: JSON.stringify({ query, variables }),
        signal,
      }));
    } catch (error: any) {
      if (error?.name === 'AbortError') throw new Error('ANI_SHOPIFY_API_TIMEOUT');
      if (attempt < 2) { await new Promise(resolve => setTimeout(resolve, 800 * (attempt + 1))); continue; }
      throw new Error('ANI_SHOPIFY_API_NETWORK_ERROR');
    }

    if ((response.status === 429 || response.status >= 500) && attempt < 3) {
      const retryAfter = Number(response.headers.get('Retry-After'));
      await new Promise(resolve => setTimeout(resolve, Math.min(15_000, retryAfter > 0 ? retryAfter * 1000 : 1000 * (attempt + 1))));
      continue;
    }
    if (response.status === 401 || response.status === 403) throw new Error('ANI_SHOPIFY_ACCESS_DENIED_CHECK_SCOPES');
    if (!response.ok) throw new Error(`ANI_SHOPIFY_API_HTTP_${response.status}`);
    const body = await response.json().catch(() => ({}));
    if (body.errors?.length) {
      const codes = body.errors.map((error: any) => error?.extensions?.code).filter(Boolean);
      if (codes.includes('ACCESS_DENIED')) throw new Error('ANI_SHOPIFY_ACCESS_DENIED_CHECK_SCOPES');
      throw new Error('ANI_SHOPIFY_GRAPHQL_QUERY_FAILED');
    }
    if (!body.data) throw new Error('ANI_SHOPIFY_GRAPHQL_EMPTY_RESPONSE');
    return body.data as T;
  }
}

async function loadProducts(input: ShopifyCredentials, token: string): Promise<{ shop: { name: string; myshopifyDomain: string }; products: ShopifyProduct[] }> {
  const products: ShopifyProduct[] = [];
  let after: string | null = null;
  let shop: { name: string; myshopifyDomain: string } | undefined;
  let variantCount = 0;

  do {
    type ProductPage = { shop: { name: string; myshopifyDomain: string }; products: { edges: Array<{ node: ShopifyProduct }>; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
    const data: ProductPage = await graphql<ProductPage>(input, token, PRODUCT_QUERY, { after });
    shop ||= data.shop;
    const page: ProductPage['products'] = data.products;
    for (const edge of page.edges) {
      const product = edge.node;
      const variants: ShopifyVariant[] = product.variants.edges.map((variantEdge: { node: ShopifyVariant }) => variantEdge.node);
      let variantCursor = product.variants.pageInfo.endCursor;
      while (product.variants.pageInfo.hasNextPage && variantCursor) {
        const variantPage = await graphql<{ product: { variants: { edges: Array<{ node: ShopifyVariant }>; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } | null }>(
          input, token, VARIANT_QUERY, { id: product.id, after: variantCursor },
        );
        const connection = variantPage.product?.variants;
        if (!connection) throw new Error('ANI_SHOPIFY_PRODUCT_NOT_FOUND_DURING_SYNC');
        variants.push(...connection.edges.map(edge => edge.node));
        product.variants.pageInfo.hasNextPage = connection.pageInfo.hasNextPage;
        variantCursor = connection.pageInfo.endCursor;
      }
      product.variants.edges = variants.map(node => ({ node }));
      products.push(product);
      if (products.length > MAX_PRODUCTS) throw new Error('ANI_SHOPIFY_CATALOG_LIMIT_EXCEEDED');
      variantCount += variants.length;
      if (variantCount > MAX_VARIANTS) throw new Error('ANI_SHOPIFY_VARIANT_LIMIT_EXCEEDED');
    }
    if (page.pageInfo.hasNextPage && !page.pageInfo.endCursor) throw new Error('ANI_SHOPIFY_CURSOR_MISSING');
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);

  if (!shop) throw new Error('ANI_SHOPIFY_STORE_UNAVAILABLE');
  return { shop, products };
}

function normalizeProducts(products: ShopifyProduct[], syncedAt: number): NormalizedCatalogProduct[] {
  const rows: NormalizedCatalogProduct[] = [];
  for (const product of products) {
    for (const { node: variant } of product.variants.edges) {
      const sku = String(variant.sku || '').trim();
      const skuNormalized = sku ? normalizeSku(sku) : undefined;
      rows.push({
        id: `shopify:${variant.id}`,
        sourceKey: SOURCE_KEY,
        sourceProductId: product.id,
        sourceVariantId: variant.id,
        sourceProductHandle: product.handle,
        title: product.title,
        variantTitle: variant.title === 'Default Title' ? '' : variant.title,
        sku,
        skuNormalized,
        productUrl: product.onlineStoreUrl || `https://aninail.com/products/${encodeURIComponent(product.handle)}`,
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
        selectionEligible: false,
        inLatestSync: true,
        syncedAt,
      });
    }
  }

  const bySku = new Map<string, NormalizedCatalogProduct[]>();
  for (const row of rows) {
    if (!row.skuNormalized) continue;
    const group = bySku.get(row.skuNormalized) || [];
    group.push(row);
    bySku.set(row.skuNormalized, group);
  }
  for (const row of rows) {
    if (row.skuNormalized) {
      const group = bySku.get(row.skuNormalized)!;
      if (group.length === 1) {
        row.productKey = makeProductKey(SOURCE_KEY, row.skuNormalized);
        row.skuMatchStatus = 'unique';
      } else {
        row.skuMatchStatus = 'duplicate';
      }
    }
    row.selectionEligible = row.status === 'ACTIVE' && row.availableForSale && row.skuMatchStatus === 'unique';
  }
  return rows;
}

async function configuredCredentials(): Promise<ShopifyCredentials> {
  const settings = await getSettings();
  const input = settings.aninailShopify;
  if (!input?.storeDomain || !input.clientId || !input.clientSecret) throw new Error('ANI_SHOPIFY_CONFIG_REQUIRED');
  normalizeDomain(input.storeDomain);
  return input;
}

/** Verifies the store, token exchange, read_products scope, and a minimal product query. */
export async function testAniNailConnection(): Promise<{ shopName: string; storeDomain: string; productReadable: boolean }> {
  const input = await configuredCredentials();
  const { accessToken } = await getAdminToken(input);
  const data = await graphql<{ shop: { name: string; myshopifyDomain: string }; products: { edges: Array<{ node: { id: string } }> } }>(
    input, accessToken,
    'query AniConnectionCheck { shop { name myshopifyDomain } products(first: 1) { edges { node { id } } } }',
    {},
  );
  return { shopName: data.shop.name, storeDomain: data.shop.myshopifyDomain, productReadable: true };
}

/** Reads and stores the Ani catalog under the same canonical shape used by Agent 1. */
export async function syncAniNailCatalog(): Promise<{
  shopName: string; fetched: number; eligible: number; missingSku: number; duplicateSku: number;
  latestSyncedAt: number; sample: Array<Pick<NormalizedCatalogProduct, 'title' | 'variantTitle' | 'sku' | 'skuMatchStatus'>>;
}> {
  const input = await configuredCredentials();
  const { accessToken } = await getAdminToken(input);
  const { shop, products } = await loadProducts(input, accessToken);
  const now = Date.now();
  const rows = normalizeProducts(products, now);
  await db.transaction('rw', db.catalog_products, async () => {
    const oldRows = await db.catalog_products.where('sourceKey').equals(SOURCE_KEY).toArray();
    for (const row of oldRows) {
      if (row.inLatestSync) await db.catalog_products.update(row.id, { inLatestSync: false });
    }
    if (rows.length) await db.catalog_products.bulkPut(rows);
  });
  return {
    shopName: shop.name,
    fetched: rows.length,
    eligible: rows.filter(row => row.selectionEligible).length,
    missingSku: rows.filter(row => row.skuMatchStatus === 'missing').length,
    duplicateSku: rows.filter(row => row.skuMatchStatus === 'duplicate').length,
    latestSyncedAt: now,
    sample: rows.slice(0, 12).map(({ title, variantTitle, sku, skuMatchStatus }) => ({ title, variantTitle, sku, skuMatchStatus })),
  };
}
