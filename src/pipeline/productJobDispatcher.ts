import { queueEngine } from '../queue/queueEngine';
import type { QueueJob } from '../queue/types';
import { pipelineRunStore } from './pipelineRunStore';
import type { CreatePipelineRunInput, PipelineRun } from './schema';

export interface SubmitProductJobInput extends CreatePipelineRunInput {
  prompt: string;
  provider: 'flow' | 'muse';
  model?: string;
  ratio?: string;
  duration?: string;
  refMediaIds?: string[];
  autoDownload?: boolean;
}

export interface SubmitProductJobResult {
  run: PipelineRun;
  job?: QueueJob;
  created: boolean;
  submitted: boolean;
}

/**
 * Create one durable product run, then submit its stable jobId to QueueEngine.
 * Replayed Sheet/agent events reuse the same run and Queue Engine job.
 */
export async function submitProductJob(input: SubmitProductJobInput): Promise<SubmitProductJobResult> {
  const result = await pipelineRunStore.createOrGet({ ...input, state: input.state || 'SELECTED' });
  let run = result.run;

  if (run.state === 'SELECTED') run = await pipelineRunStore.transition(run.id, 'QUEUED');
  if (run.state !== 'QUEUED') {
    return { run, job: queueEngine.getJob(run.jobId), created: result.created, submitted: false };
  }

  // Reusing run.jobId makes submitJob idempotent in memory and after IndexedDB recovery.
  const job = await queueEngine.submitJob({
    id: run.jobId,
    owner: 'pipeline',
    label: `${run.sourceKey} · ${run.sku}`,
    prompts: [input.prompt],
    provider: input.provider,
    mediaType: 'Video',
    model: input.model,
    ratio: input.ratio,
    duration: input.duration,
    refMediaIds: input.refMediaIds,
    autoDownload: input.autoDownload,
    settings: {
      pipelineRunId: run.id,
      sourceKey: run.sourceKey,
      sku: run.sku,
      productKey: run.productKey,
      batchId: run.batchId,
      idempotencyKey: run.idempotencyKey,
      productUrl: run.productUrl,
      imageUrl: run.imageUrl,
      imageHash: run.imageHash,
      promptVersion: run.promptVersion,
    },
  });
  return { run, job, created: result.created, submitted: true };
}
