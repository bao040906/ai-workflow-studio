# A1-02 Ani Nail Shopify setup

The connector reads Ani Nail products and variants into the shared `NormalizedCatalogProduct` schema. It only selects active, available variants with one unique SKU. Rows with a missing or repeated SKU stay in the catalog for review and are not generation eligible.

## Create Shopify credentials

1. In Shopify Dev Dashboard, create an app using **Start from Dev Dashboard**.
2. Create a version and select exactly `read_products` under Admin API access scopes. Do not add product write, orders, customers, or other scopes. Release the version.
3. Install the app on the Ani Nail store. The app and store must be in the same Shopify organization for client-credentials authentication.
4. In the app's **Settings**, copy its **Client ID** and **Client Secret**.
5. In Shopify Admin, open **Settings → Domains** and copy the store's `*.myshopify.com` domain. Do not enter the public `aninail.com` storefront domain.

## Connect the extension

1. Update/reload AI Workflow Studio version 1.6.73.
2. Open the extension **Settings → Agent 1 · A1-02 Ani Nail catalog**.
3. Enter the `myshopify.com` domain, Client ID, and Client Secret directly into the extension settings.
4. Select **Kiểm tra API**. After it succeeds, select **Đồng bộ catalog Ani**.
5. Review the counts for eligible variants, missing SKUs, and duplicate SKUs.

The extension exchanges the client credentials for a short-lived Shopify token when it runs; it does not ask you to copy that token. The Client Secret is stored in this Chrome profile and excluded from extension backup files and Git. Keep the browser profile protected; never paste credentials into chat/email or commit them.

If Shopify reports that the app and store aren't in the same organization, client-credentials auth can't be used for that store. Use a supported OAuth/custom-distribution flow with a protected backend instead of granting broad access to this extension.
