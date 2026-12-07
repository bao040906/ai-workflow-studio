# A1-01 Dragon catalog setup

A1-01 uses the same `NormalizedCatalogProduct` contract, SKU normalization, duplicate checks, local catalog store, and Google Sheet writer as A1-02 Ani.

## Available now

The extension accepts a Dragon catalog export in CSV or JSON and stores it as a snapshot under `dragonnail.com`. Each row should contain product/variant ID, title, SKU, product URL, image URL, availability, and optional variant options. Shopify-style product JSON with a `products` array and nested `variants` is supported. CSV accepts common export headers such as `Handle`, `Title`, `Variant ID`, `Variant SKU`, `Variant Price`, `Image Src`, and `Option1 Value`.

Rows with missing or repeated SKUs stay visible in the catalog but are not eligible for selection. Re-importing a file replaces the current Dragon snapshot marker without deleting old catalog rows. Use **Ghi Dragon vào Sheet** after the import to mirror it to `Sheet vận hành`.

## Dragon API connector

The source-specific API is intentionally not guessed. Before enabling a live Dragon API connector, configure its official endpoint and read-only authentication method in the local bridge adapter. Keep its secret in `mcp-server/.env`, map its pagination and image fields into the shared catalog contract, and preserve the same snapshot/duplicate checks. Do not add credentials to extension storage, the Canvas, GitHub, or backups.

The currently known Dragon site key is `dragonnail.com`; replace it in the adapter only if the actual catalog API belongs to a different host.

## Google Sheet

Set up the shared Sheet writer once using [A1-01/A1-02 Google Sheet setup](A1-GOOGLE-SHEETS-SETUP.md). The Dragon export and future API connector use that same writer.
