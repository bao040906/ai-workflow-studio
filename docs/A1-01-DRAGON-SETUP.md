# A1-01 Dragon catalog setup

A1-01 uses the same `NormalizedCatalogProduct` contract, SKU normalization, duplicate checks, local catalog store, and Google Sheet writer as A1-02 Ani.

## Available now

The extension accepts a Dragon catalog export in CSV or JSON and stores it as a snapshot under `dragonnail.com`. Each row should contain product/variant ID, title, SKU, product URL, image URL, availability, and optional variant options. Shopify-style product JSON with a `products` array and nested `variants` is supported. CSV accepts common export headers such as `Handle`, `Title`, `Variant ID`, `Variant SKU`, `Variant Price`, `Image Src`, and `Option1 Value`.

Rows with missing or repeated SKUs stay visible in the catalog but are not eligible for selection. Re-importing a file replaces the current Dragon snapshot marker without deleting old catalog rows. Use **Ghi Dragon vào Sheet** after the import to mirror it to `Sheet vận hành`.

## Dragon API connector

The extension now has **Kiểm tra API Dragon** and **Đồng bộ API Dragon** beside the CSV/JSON import. It calls a read-only HTTPS REST/JSON endpoint through the local bridge, converts products and variants into the same catalog schema as Ani, tracks paging, and applies the same missing/duplicate-SKU review. The API token never enters extension storage.

Set these values in `mcp-server/.env` using `aninail.env.example` as the template:

```ini
DRAGON_API_URL=https://<official-api-host>/<read-only-products-endpoint>
DRAGON_API_TOKEN=<local-read-only-token>
DRAGON_API_AUTH_HEADER=Authorization
DRAGON_API_AUTH_SCHEME=Bearer
DRAGON_API_PAGE_PARAM=page
DRAGON_API_LIMIT_PARAM=limit
DRAGON_API_PAGE_SIZE=100
DRAGON_API_ITEMS_PATH=
DRAGON_API_NEXT_PATH=
```

Use the API provider's documented read-only URL and auth header. If it uses an API key header, set `DRAGON_API_AUTH_HEADER` (for example `X-API-Key`) and leave `DRAGON_API_AUTH_SCHEME` empty. If the response nests its records, set `DRAGON_API_ITEMS_PATH` (for example `data.products`); if it returns a `next` URL, the default auto-detection handles it, or set `DRAGON_API_NEXT_PATH` to the provider's next-link field. Set either page/limit parameter to blank when the endpoint does not support it. Restart the bridge after changing `.env`.

The connector intentionally does not guess Dragon's real URL or credentials. Once those arrive, run **Kiểm tra API Dragon** first; then sync and inspect the returned counts before sending the snapshot to the shared Sheet.

## Google Sheet

Set up the shared Sheet writer once using [A1-01/A1-02 Google Sheet setup](A1-GOOGLE-SHEETS-SETUP.md). Both Dragon API/CSV imports and Ani use that same writer.
