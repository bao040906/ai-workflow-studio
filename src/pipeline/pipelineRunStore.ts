import { db, type AppDatabase } from '../storage/db';
import {
  canTransitionPipelineState, makeIdempotencyKey, makeProductKey, normalizeSku, normalizeSourceKey,
  type CreatePipelineRunInput, type PipelineError, type PipelineRun, type PipelineRunPatch, type PipelineState,
} from './schema';

export class DuplicateActiveProductRunError extends Error {
  readonly code = 'PIPELINE_ACTIVE_PRODUCT_DUPLICATE';
  constructor(readonly existingRun: PipelineRun) {
    super(`An active run already exists for ${existingRun.sourceKey}/${existingRun.sku} (${existingRun.jobId}).`);
    this.name = 'DuplicateActiveProductRunError';
  }
}

export class InvalidPipelineTransitionError extends Error {
  readonly code = 'PIPELINE_INVALID_STATE_TRANSITION';
  constructor(from: PipelineState, to: PipelineState) {
    super(`Pipeline state cannot transition from ${from} to ${to}.`);
    this.name = 'InvalidPipelineTransitionError';
  }
}

export interface CreatePipelineRunResult { run: PipelineRun; created: boolean; }

function makeId(prefix: string): string {
  const random = globalThis.crypto?.randomUUID?.();
  return `${prefix}_${random || `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`}`;
}

/** Durable lock/idempotency ledger; unique IndexedDB indexes cover worker/page races. */
export class PipelineRunStore {
  constructor(private readonly database: AppDatabase = db) {}

  async createOrGet(input: CreatePipelineRunInput): Promise<CreatePipelineRunResult> {
    const sourceKey = normalizeSourceKey(input.source);
    const sku = normalizeSku(input.sku);
    const productKey = makeProductKey(sourceKey, sku);
    const batchId = input.batchId.normalize('NFKC').trim();
    if (!batchId) throw new Error('PIPELINE_BATCH_ID_REQUIRED');
    const idempotencyKey = makeIdempotencyKey(sourceKey, sku, batchId);
    if (input.idempotencyKey && input.idempotencyKey !== idempotencyKey) throw new Error('PIPELINE_IDEMPOTENCY_KEY_MISMATCH');
    if (input.jobId && !/^pjob_[A-Za-z0-9_-]{8,100}$/.test(input.jobId)) throw new Error('PIPELINE_JOB_ID_INVALID');
    const now = Date.now();

    try {
      return await this.database.transaction('rw', this.database.pipeline_runs, async () => {
        const sameDelivery = await this.database.pipeline_runs.where('idempotencyKey').equals(idempotencyKey).first();
        if (sameDelivery) {
          if (input.jobId && sameDelivery.jobId !== input.jobId) throw new Error('PIPELINE_JOB_ID_CONFLICT');
          return { run: sameDelivery, created: false };
        }
        const activeRun = await this.database.pipeline_runs.where('activeProductKey').equals(productKey).first();
        if (activeRun) throw new DuplicateActiveProductRunError(activeRun);

        const run: PipelineRun = {
          id: makeId('prun'), sourceKey, sku, productKey, activeProductKey: productKey,
          batchId, jobId: input.jobId || makeId('pjob'), idempotencyKey,
          provider: input.provider, catalogItemId: input.catalogItemId,
          state: input.state || 'SELECTED', approvalState: 'pending',
          productUrl: input.productUrl, imageUrl: input.imageUrl, imageHash: input.imageHash,
          promptVersion: input.promptVersion, createdAt: now, updatedAt: now,
        };
        await this.database.pipeline_runs.add(run);
        return { run, created: true };
      });
    } catch (error) {
      if (error instanceof DuplicateActiveProductRunError) throw error;
      // Another context may have committed first; recover the winning record.
      const sameDelivery = await this.database.pipeline_runs.where('idempotencyKey').equals(idempotencyKey).first();
      if (sameDelivery) {
        if (input.jobId && sameDelivery.jobId !== input.jobId) throw new Error('PIPELINE_JOB_ID_CONFLICT');
        return { run: sameDelivery, created: false };
      }
      const activeRun = await this.database.pipeline_runs.where('activeProductKey').equals(productKey).first();
      if (activeRun) throw new DuplicateActiveProductRunError(activeRun);
      throw error;
    }
  }

  getById(runId: string): Promise<PipelineRun | undefined> {
    return this.database.pipeline_runs.get(runId);
  }

  getByIdempotencyKey(key: string): Promise<PipelineRun | undefined> {
    return this.database.pipeline_runs.where('idempotencyKey').equals(key).first();
  }

  getByJobId(jobId: string): Promise<PipelineRun | undefined> {
    return this.database.pipeline_runs.where('jobId').equals(jobId).first();
  }

  /** Release only the file Agent's lock, retaining media, state and history. */
  async closeFileAgentRun(jobId: string): Promise<void> {
    await this.database.transaction('rw', this.database.pipeline_runs, async()=>{
      const run=await this.getByJobId(jobId);
      if (!run) return;
      if (!run.jobId.startsWith('pjob_file_') || run.promptVersion!=='file-agent-v1') throw Error('FILE_AGENT_RUN_SCOPE_MISMATCH');
      await this.database.pipeline_runs.put({...run,activeProductKey:undefined,fileAgentClosedAt:Date.now(),updatedAt:Date.now()});
    });
  }

  async list(options: { states?: readonly PipelineState[]; limit?: number } = {}): Promise<PipelineRun[]> {
    const limit = Math.max(1, Math.min(500, Math.trunc(options.limit || 100)));
    const rows = await this.database.pipeline_runs.orderBy('updatedAt').reverse().toArray();
    return rows.filter(run => !options.states?.length || options.states.includes(run.state)).slice(0, limit);
  }

  async transition(runId: string, nextState: PipelineState, patch: PipelineRunPatch = {}): Promise<PipelineRun> {
    return this.database.transaction('rw', this.database.pipeline_runs, async () => {
      const run = await this.database.pipeline_runs.get(runId);
      if (!run) throw new Error('PIPELINE_RUN_NOT_FOUND');
      if (!canTransitionPipelineState(run.state, nextState)) throw new InvalidPipelineTransitionError(run.state, nextState);
      const now = Date.now();
      const updated: PipelineRun = {
        ...run, ...patch, state: nextState,
        approvalState: nextState === 'REVIEW' ? 'pending'
          : nextState === 'APPROVED' ? 'approved'
          : nextState === 'REJECTED' ? 'rejected'
          : run.state === 'REVIEW' && nextState === 'QUEUED' ? 'redo'
          : patch.approvalState ?? run.approvalState,
        resumeState: nextState === 'FINAL' || (run.state === 'RETRYABLE_ERROR' && nextState === run.resumeState)
          ? undefined : run.resumeState,
        lastError: nextState === 'RETRYABLE_ERROR' || nextState === 'RECONCILIATION_REQUIRED' ? run.lastError : undefined,
        activeProductKey: run.fileAgentClosedAt || nextState === 'FINAL' || nextState === 'REJECTED' ? undefined : run.activeProductKey || run.productKey,
        updatedAt: now, completedAt: nextState === 'FINAL' || nextState === 'REJECTED' ? now : undefined,
      };
      await this.database.pipeline_runs.put(updated);
      return updated;
    });
  }

  async markRetryableError(runId: string, error: Omit<PipelineError, 'occurredAt'>): Promise<PipelineRun> {
    if (!error.retryable) throw new Error('PIPELINE_ERROR_NOT_RETRYABLE');
    return this.database.transaction('rw', this.database.pipeline_runs, async () => {
      const run = await this.database.pipeline_runs.get(runId);
      if (!run) throw new Error('PIPELINE_RUN_NOT_FOUND');
      if (run.state === 'FINAL' || run.state === 'REJECTED') throw new InvalidPipelineTransitionError(run.state, 'RETRYABLE_ERROR');
      const now = Date.now();
      const updated: PipelineRun = {
        ...run, resumeState: run.state, state: 'RETRYABLE_ERROR',
        lastError: { ...error, occurredAt: now }, activeProductKey: run.fileAgentClosedAt ? undefined : run.productKey, updatedAt: now,
      };
      await this.database.pipeline_runs.put(updated);
      return updated;
    });
  }

  async retry(runId: string): Promise<PipelineRun> {
    const run = await this.getById(runId);
    if (!run) throw new Error('PIPELINE_RUN_NOT_FOUND');
    if (run.state !== 'RETRYABLE_ERROR' || !run.resumeState) throw new Error('PIPELINE_RETRY_NOT_SAFE');
    return this.transition(runId, run.resumeState);
  }

  async markReconciliationRequired(runId: string, error: Omit<PipelineError, 'occurredAt'>): Promise<PipelineRun> {
    return this.database.transaction('rw', this.database.pipeline_runs, async () => {
      const run = await this.database.pipeline_runs.get(runId);
      if (!run) throw new Error('PIPELINE_RUN_NOT_FOUND');
      if (run.state === 'FINAL' || run.state === 'REJECTED') throw new InvalidPipelineTransitionError(run.state, 'RECONCILIATION_REQUIRED');
      const now = Date.now();
      const updated: PipelineRun = {
        ...run,
        state: 'RECONCILIATION_REQUIRED',
        lastError: { ...error, retryable: false, occurredAt: now },
        activeProductKey: run.fileAgentClosedAt ? undefined : run.productKey,
        updatedAt: now,
      };
      await this.database.pipeline_runs.put(updated);
      return updated;
    });
  }
}

export const pipelineRunStore = new PipelineRunStore();
