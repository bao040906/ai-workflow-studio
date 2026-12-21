import {createShopifyCatalog} from './shopify-catalog.mjs';
const reader=createShopifyCatalog({envPrefix:'DRAGON',sourceKey:'dragonnail.com',errorPrefix:'DRAGON',idPrefix:'shopify:dragonnail.com'});
export const testDragonShopifyConnection=async()=>{const status=await reader.testConnection();return {...status,sourceName:status.shopName,endpointHost:status.storeDomain};};
export const streamDragonShopifyCatalog=reader.streamCatalog;
