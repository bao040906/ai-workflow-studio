import {createShopifyCatalog} from './shopify-catalog.mjs';
const reader=createShopifyCatalog();
export const testAniNailConnection=reader.testConnection;
export const streamAniNailCatalog=reader.streamCatalog;
