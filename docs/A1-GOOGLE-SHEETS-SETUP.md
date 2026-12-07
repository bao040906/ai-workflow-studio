# A1-01/A1-02 Google Sheet setup

The extension stages a catalog snapshot in batches through the local bridge, then commits it to the project's `Sheet vận hành` tab. Shopify and Dragon credentials never go into this Google connector. An interrupted upload stays in the hidden staging tab and does not replace the current operational rows.

## 1. Create the Apps Script Web App

1. Create a Google Apps Script project and paste `mcp-server/google-sheets-catalog.gs` into `Code.gs`.
2. Open **Project Settings → Script Properties** and add:
   - `A1_SHEET_ID` = `19N_UKF95OrhjtPlW0b3lr0lvCQgsp8OvL3aEgV1wHeY`
   - `A1_SHEET_NAME` = `Sheet vận hành`
   - `A1_SYNC_TOKEN` = a new random secret of at least 32 characters
3. Deploy as a **Web app**, execute as your Google account, and choose the access setting that lets the local bridge reach it. The script checks the token on every request and uses your account's Sheet access.
4. Copy the deployed URL ending in `/exec`.

The first successful catalog commit adds columns W–Y (`Catalog item ID`, `SKU match`, `Đồng bộ mới nhất`) and a hidden staging tab. Existing operational columns A–V are preserved for the same source+SKU.

## 2. Configure the local bridge

In `mcp-server/.env`, add the Web App URL and use the same random value in both places:

```ini
GOOGLE_SHEETS_WEBAPP_URL=https://script.google.com/macros/s/DEPLOYMENT_ID/exec
GOOGLE_SHEETS_SYNC_TOKEN=the-same-random-secret
```

Keep `GOOGLE_SHEETS_SYNC_TOKEN` in Apps Script properties and the local `.env`; do not put it in the extension, repository, Canvas, or backup. Restart the MCP bridge after changing `.env`.

## 3. Verify and write

In extension Settings, paste the local bridge token, press **Kiểm tra Google Sheet**, then use **Ghi catalog Ani vào Sheet** or **Ghi Dragon vào Sheet**. Dragon can first be synced from its configured read-only API or imported from CSV/JSON. The Sheet writer upserts by source variant identity, preserves user selections and job/output fields for the same product key, retains rows absent from the latest source snapshot, and disables selection for missing/duplicate SKUs.

The API is not considered connected until the extension reports the target spreadsheet and tab, and a real catalog sync has completed. Google Apps Script may require you to authorize its Sheet access during the first run.
