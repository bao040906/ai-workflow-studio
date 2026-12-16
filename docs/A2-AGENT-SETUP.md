# Agent 2 setup

Agent 2 works from the durable local pipeline run created by A1-04. The row's
catalog item ID, Sheet job ID, and idempotency key must match before a status
can be written back to Google Sheets.

## Review and Flow export

1. In Extension Settings, choose **Đồng bộ trạng thái Canvas / Sheet**.
2. When the Canvas branch reaches **Chờ duyệt**, open its draft and review it.
3. Click **Duyệt** or **Không duyệt**. A rejected run is closed and its active
   product lock is released.
4. For an approved Flow run, click **Tải Flow 1080p**. The exporter only marks
   the step complete after Chrome reports a non-empty download and the receipt
   says `1080p`. If the Flow tab/project or result handle changed, the run is
   held for reconciliation rather than exporting an unrelated tile.

Muse approval is recorded, but Muse's 1080p download is not automated by this
Flow-specific exporter.

## Logo and output folder

Copy `mcp-server/aninail.env.example` to `mcp-server/.env` if needed, then set
these local-only variables to paths on the bridge machine:

```ini
A2_FFMPEG_PATH=ffmpeg
A2_FFPROBE_PATH=ffprobe
A2_LOGO_PATH=C:/absolute/path/to/logo.png
A2_OUTPUT_DIR=C:/absolute/path/to/finished-videos
# Optional when Chrome's download folder is not %USERPROFILE%/Downloads:
A2_DOWNLOAD_DIR=C:/absolute/path/to/chrome-downloads
```

Install FFmpeg/FFprobe or set their absolute executable paths. Agent 2 accepts
only an MP4 located inside `A2_DOWNLOAD_DIR` (default: the current user's
Downloads folder). It writes to `A2_OUTPUT_DIR/YYYY-MM-DD/SKU/`, rechecks the
output with FFprobe, and only then marks the run final in the local ledger and
Sheet. It never deletes the original Flow download.

## Deploying the Sheet action

The Apps Script writer now accepts the `pipeline` action. Paste the updated
`mcp-server/google-sheets-catalog.gs` into the Apps Script project, save, deploy
a new Web App version, and restart the local bridge. The extension build also
needs to be reloaded before the Agent 2 panel appears.

If logo/FFmpeg/output paths are missing, the 1080p download remains recorded;
the run stays retryable and is not labeled complete.
