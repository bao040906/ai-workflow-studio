# A1-02 Ani Nail Shopify setup

The connector reads products and variants through Shopify Admin GraphQL, normalizes the catalog into the shared A1 schema, and stores it in the extension's IndexedDB. Active, available variants with one unique SKU are eligible; missing or duplicate SKUs remain visible for review.

## Current progress

The Ani Nail Shopify `read_products` connection and catalog sync have been verified. The latest reported local snapshot contained 71,741 variants; missing and duplicate SKUs remain marked for review. Sheet upsert is tracked separately as A1-03: its bridge and Apps Script code are ready, but the Apps Script Web App and local Sheet URL/token still need to be configured before a real Sheet write can be confirmed.

## Create the Shopify app

1. Open the [Shopify Dev Dashboard](https://dev.shopify.com/dashboard) and create an app with **Start from Dev Dashboard**.
2. Create an app version with exactly the `read_products` Admin API scope. Do not add product write, orders, customer, inventory, or theme scopes.
3. Release that version and install the app on the Ani Nail store.
4. Under the app's **Settings**, copy the **Client ID** and **Client Secret**. Keep the Secret on this machine; never send it in chat, email, GitHub, the extension, or Canvas Web.
5. In Shopify Admin, open **Settings → Domains** and copy the store's `*.myshopify.com` domain. Do not use the public `aninail.com` storefront domain.

The Shopify app and store must be in the same Shopify organization for this client-credentials setup. If Shopify returns `shop_not_permitted`, confirm both appear under the same organization in Dev Dashboard; admin access to a store alone doesn't satisfy this rule.

## Configure the local bridge

1. Go to the extension's `mcp-server` folder.
2. Copy `aninail.env.example` to `.env`. `.env` is ignored by Git.
3. Fill in `ANINAIL_SHOP_DOMAIN`, `ANINAIL_SHOPIFY_CLIENT_ID`, and `ANINAIL_SHOPIFY_CLIENT_SECRET` in `.env`.
4. Generate a random bridge key with:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

   Put the same value in `ANINAIL_BRIDGE_TOKEN` in `.env`. Do not reuse the Shopify Client Secret as this key.
5. Restart the local MCP bridge (`npm start` from the `mcp-server` folder). It listens only on `127.0.0.1:8765`; Shopify credentials and access tokens remain in this local server process.

## Connect and sync

1. Reload AI Workflow Studio version **1.6.82** from the browser's extensions page.
2. Open extension **Settings → Agent 1 · A1-02 Ani Nail catalog**.
3. Paste `ANINAIL_BRIDGE_TOKEN` into **Khóa kết nối local MCP bridge**, then save settings.
4. Select **Kiểm tra API**. If it succeeds, select **Đồng bộ catalog Ani** and review the eligible, missing-SKU, and duplicate-SKU counts.
5. To mirror the catalog into the operations Sheet, complete the Google Apps Script steps in [A1-01/A1-02 Google Sheet setup](A1-GOOGLE-SHEETS-SETUP.md), then select **Kiểm tra Google Sheet** and **Ghi catalog Ani vào Sheet**.

Only the local bridge token is stored by the extension and it is excluded from backups. The connector rejects any Shopify token whose granted scopes aren't exactly `read_products`; client credentials are exchanged for a short-lived Shopify token at runtime and the token is never returned to the extension UI.
