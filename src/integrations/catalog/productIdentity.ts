import type { NormalizedCatalogProduct } from '../../pipeline/catalogSchema';

type ProductIdentityInput = Pick<NormalizedCatalogProduct,
  'sourceKey' | 'sourceProductId' | 'sourceVariantId' | 'productUrl' | 'id'>;

/** Ignore query/tracking strings so variant links for one product share a key. */
export function normalizeCatalogProductUrl(value: unknown): string {
  return String(value || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
}

/** Use the parent URL, then the source product ID when a URL is unavailable. */
export function catalogProductIdentity(row: ProductIdentityInput): string {
  const productUrl = normalizeCatalogProductUrl(row.productUrl);
  if (productUrl) return `url:${productUrl}`;
  const productId = String(row.sourceProductId || '').trim();
  if (productId) return `product:${productId}`;
  const variantId = String(row.sourceVariantId || '').trim();
  return variantId ? `variant:${variantId}` : `record:${String(row.id || '').trim()}`;
}

export function catalogProductKey(row: ProductIdentityInput): string {
  return `${String(row.sourceKey || '').trim()}\u0000${catalogProductIdentity(row)}`;
}
