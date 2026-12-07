# Product video pipeline data contract (A1-00)

Shared foundation for the Dragon/Ani sync agent, AI Workflow Studio, and approved-video export agent.

## Identity and duplicate protection

- `sourceKey` is the normalized website host/vendor key; `sku` is Unicode-normalized, trimmed, whitespace-free, and case-insensitive.
- `productKey` identifies one website + SKU. `batchId` identifies one explicit selection batch.
- `idempotencyKey = productKey + batchId` makes a repeated delivery of the same selection return the same pipeline record.
- The record creates `jobId` once. The agent must pass this ID to the existing Queue Engine.
- Unique IndexedDB indexes on idempotency key, active product key, and job ID stop duplicate jobs across page/service-worker restarts and competing extension contexts. The product lock stays until `FINAL`; a deliberate later run uses a new batch ID.
- This lock is local to one Chrome profile/extension IndexedDB. Cross-computer locking requires the central API/Sheet sync agent to claim the same `productKey` transactionally; the local ledger alone cannot guarantee uniqueness across machines.

## A1-02 Ani catalog mapping

- Shopify products and variants are normalized into `NormalizedCatalogProduct`, the same source catalog contract intended for Dragon ingestion.
- Each row is keyed by Shopify variant ID, never by an image or a possibly duplicated SKU. A normalized SKU is eligible for a `productKey` only when it is present and unique within the Ani catalog snapshot.
- Missing or duplicate SKUs remain visible for review and cannot be selected for a generation job. A catalog refresh only updates `catalog_products`; it never overwrites approval, pipeline state, or output paths in `pipeline_runs`.
- A1-02 reads products and variant images/options with Shopify Admin GraphQL. The app must have exactly the `read_products` scope. It does not need product write, order, customer, or theme permissions.
- Shopify credentials are used only by the local MCP bridge and kept in its ignored `mcp-server/.env` file. The extension stores only a local bridge key; the Shopify Client Secret and access token never enter the extension or Canvas Web. Never paste credentials into chat/email or commit them.

## State and approval contract

Machine states and Vietnamese Sheet labels live in `src/pipeline/schema.ts`. Normal path:

`SCANNED → READY → SELECTED → QUEUED → GENERATING → REVIEW → APPROVED → WAITING_1080 → DOWNLOADED_1080 → LOGO_PROCESSING → LOGO_DONE → FINAL`

Approval is separate (`pending`, `approved`, `redo`, `rejected`). Export starts only after `APPROVED`. Ambiguous provider outcomes enter `RECONCILIATION_REQUIRED`. A retryable error stores `resumeState`, so retry resumes the same job rather than creating a duplicate.

## Stored fields and safe update rules

Each `PipelineRun` stores source/SKU, batch/job/idempotency identifiers, state, approval, product/image references, prompt version, draft video URL, 1080p and final paths, error code/stage/message, and timestamps. IndexedDB schema v2 stores these in `pipeline_runs`.

- Product-catalog upserts must preserve approval, completed state, and output paths.
- Never resubmit an ambiguous provider task until the existing `jobId` is reconciled.
- Record download/FFmpeg errors per product; retry only that stage and preserve the validated 1080p source.
- IndexedDB is the local catalog and idempotency ledger. The Google Apps Script mirror is configured separately in the local bridge and can be retried without exposing Shopify or Google secrets to the extension.

## Operational Sheet mapping

Keep the `Sheet vận hành` row keyed by `productKey` and `batchId`, with distinct columns for `jobId`, `idempotencyKey`, approval state, output directory, final path, error code, error stage, error detail, and update time. Catalog sync upserts by source variant identity, preserves operational fields for the same source+SKU, retains rows absent from the latest snapshot, and appends new products. Never overwrite an approved/final row with a catalog refresh; append a new batch only after the previous run reaches `FINAL`.
