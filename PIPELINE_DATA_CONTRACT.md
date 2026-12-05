# Product video pipeline data contract (A1-00)

Shared foundation for the Dragon/Ani sync agent, AI Workflow Studio, and approved-video export agent.

## Identity and duplicate protection

- `sourceKey` is the normalized website host/vendor key; `sku` is Unicode-normalized, trimmed, whitespace-free, and case-insensitive.
- `productKey` identifies one website + SKU. `batchId` identifies one explicit selection batch.
- `idempotencyKey = productKey + batchId` makes a repeated delivery of the same selection return the same pipeline record.
- The record creates `jobId` once. The agent must pass this ID to the existing Queue Engine.
- Unique IndexedDB indexes on idempotency key, active product key, and job ID stop duplicate jobs across page/service-worker restarts and competing extension contexts. The product lock stays until `FINAL`; a deliberate later run uses a new batch ID.
- This lock is local to one Chrome profile/extension IndexedDB. Cross-computer locking requires the central API/Sheet sync agent to claim the same `productKey` transactionally; the local ledger alone cannot guarantee uniqueness across machines.

## State and approval contract

Machine states and Vietnamese Sheet labels live in `src/pipeline/schema.ts`. Normal path:

`SCANNED → READY → SELECTED → QUEUED → GENERATING → REVIEW → APPROVED → WAITING_1080 → DOWNLOADED_1080 → LOGO_PROCESSING → LOGO_DONE → FINAL`

Approval is separate (`pending`, `approved`, `redo`, `rejected`). Export starts only after `APPROVED`. Ambiguous provider outcomes enter `RECONCILIATION_REQUIRED`. A retryable error stores `resumeState`, so retry resumes the same job rather than creating a duplicate.

## Stored fields and safe update rules

Each `PipelineRun` stores source/SKU, batch/job/idempotency identifiers, state, approval, product/image references, prompt version, draft video URL, 1080p and final paths, error code/stage/message, and timestamps. IndexedDB schema v2 stores these in `pipeline_runs`.

- Product-catalog upserts must preserve approval, completed state, and output paths.
- Never resubmit an ambiguous provider task until the existing `jobId` is reconciled.
- Record download/FFmpeg errors per product; retry only that stage and preserve the validated 1080p source.
- Until the Sheet/website connector exists, IndexedDB is the extension's durable idempotency lock; the Sheet is its operational mirror.

## Operational Sheet mapping

Keep the `Sheet vận hành` row keyed by `productKey` and `batchId`, with distinct columns for `jobId`, `idempotencyKey`, approval state, output directory, final path, error code, error stage, error detail, and update time. Never overwrite an approved/final row with a catalog refresh; append a new batch only after the previous run reaches `FINAL`.
