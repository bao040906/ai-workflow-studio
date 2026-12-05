/** Canonical catalog row shared by Dragon/Ani product ingestion and downstream agents. */
export type CatalogSkuMatchStatus = 'unique' | 'missing' | 'duplicate';

export interface NormalizedCatalogProduct {
  /** Stable source variant ID; intentionally not SKU-based so ambiguous SKUs never merge. */
  id: string;
  sourceKey: string;
  sourceProductId: string;
  sourceVariantId: string;
  sourceProductHandle: string;
  title: string;
  variantTitle: string;
  sku: string;
  skuNormalized?: string;
  productKey?: string;
  productUrl: string;
  imageUrl?: string;
  imageAlt?: string;
  vendor?: string;
  productType?: string;
  status: string;
  availableForSale: boolean;
  price?: string;
  currencyCode?: string;
  selectedOptions: Array<{ name: string; value: string }>;
  sourceUpdatedAt?: string;
  skuMatchStatus: CatalogSkuMatchStatus;
  selectionEligible: boolean;
  inLatestSync: boolean;
  syncedAt: number;
}
