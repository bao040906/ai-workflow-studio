import { pipelineRunStore } from './pipelineRunStore';
import { syncCanvasProductRuns } from '../integrations/catalog/selectedProductRunner';
import type { PipelineRun } from './schema';

const BRIDGE_URL = 'http://127.0.0.1:8765';

async function postBridge(path: string, token: string, body: Record<string, unknown>): Promise<any> {
  if (!token.trim()) throw new Error('CATALOG_BRIDGE_TOKEN_REQUIRED');
  let response: Response;
  try {
    response = await fetch(`${BRIDGE_URL}${path}`, {
      method: 'POST', mode: 'cors',
      headers: { Authorization: `Bearer ${token.trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(900_000),
      targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' });
  } catch (error: any) {
    throw new Error(`A2_BRIDGE_UNAVAILABLE|${String(error?.name || 'NetworkError')}: ${String(error?.message || error).slice(0, 150)}`);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) throw new Error(String(result.errorCode || 'A2_BRIDGE_REQUEST_FAILED'));
  return result.result || result;
}

function sheetState(run: PipelineRun) {
  return {
    catalogItemId: run.catalogItemId, jobId: run.jobId, idempotencyKey: run.idempotencyKey,
    state: run.state, approvalState: run.approvalState,
    videoDraftUrl: run.videoDraftUrl, video1080Path: run.video1080Path,
    outputDirectory: run.outputDirectory, finalPath: run.finalPath,
    errorCode: run.lastError?.code, errorStage: run.lastError?.stage, errorDetails: run.lastError?.message,
  };
}

export async function syncA2RunsToSheet(token: string) {
  const canvas = await syncCanvasProductRuns();
  const runs = await pipelineRunStore.list({ limit: 300 });
  const items = runs.filter(run => !!run.catalogItemId && !['SELECTED', 'READY', 'SCANNED'].includes(run.state)).map(sheetState);
  let sheetUpdated = 0;
  for (let offset = 0; offset < items.length; offset += 50) {
    const result = await postBridge('/catalog/sheet/pipeline', token, { action: 'pipeline', items: items.slice(offset, offset + 50) });
    sheetUpdated += Number(result.updated || 0);
  }
  return { ...canvas, sheetUpdated, runs: await pipelineRunStore.list({ limit: 100 }) };
}

async function writeRunToSheet(token: string, run: PipelineRun) {
  if (!run.catalogItemId) return;
  await postBridge('/catalog/sheet/pipeline', token, { action: 'pipeline', items: [sheetState(run)] });
}

export async function decideA2Run(token: string, runId: string, decision: 'approve' | 'reject') {
  let run = await pipelineRunStore.getById(runId);
  if (!run) throw new Error('PIPELINE_RUN_NOT_FOUND');
  const target = decision === 'approve' ? 'APPROVED' : 'REJECTED';
  if (run.state === 'REVIEW') run = await pipelineRunStore.transition(run.id, target);
  else if (run.state !== target) throw new Error('A2_RUN_NOT_WAITING_FOR_REVIEW');
  await writeRunToSheet(token, run);
  return run;
}

function sendRuntimeMessage<T>(action: string, payload: Record<string, unknown>): Promise<T> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return Promise.reject(new Error('EXTENSION_BACKGROUND_UNAVAILABLE'));
  return new Promise((resolve, reject) => chrome.runtime.sendMessage({ action, payload }, response => {
    const runtimeError = chrome.runtime.lastError;
    if (runtimeError) reject(new Error(runtimeError.message || 'EXTENSION_BACKGROUND_UNAVAILABLE'));
    else if (!response?.success) reject(new Error(String(response?.error || 'A2_ACTION_FAILED')));
    else resolve(response as T);
  }));
}

export async function exportApprovedFlow1080(token: string, runId: string) {
  const before = await pipelineRunStore.getById(runId);
  if (!before) throw new Error('PIPELINE_RUN_NOT_FOUND');
  if (before.state !== 'APPROVED' && !(before.state === 'RETRYABLE_ERROR' && before.resumeState === 'WAITING_1080')) throw new Error('A2_APPROVAL_REQUIRED');
  const response = await sendRuntimeMessage<{ run: PipelineRun; receipt: { filename: string; bytes: number; resolution: string } }>('PIPELINE_EXPORT_APPROVED_1080', { runId });
  await writeRunToSheet(token, { ...response.run, state: 'WAITING_1080' });
  await writeRunToSheet(token, response.run);
  return response;
}

export async function addLogoAndFinalize(token: string, runId: string) {
  let run = await pipelineRunStore.getById(runId);
  if (!run) throw new Error('PIPELINE_RUN_NOT_FOUND');
  if (run.state === 'RETRYABLE_ERROR' && run.resumeState === 'LOGO_DONE' && run.finalPath) {
    run = await pipelineRunStore.retry(run.id);
    run = await pipelineRunStore.transition(run.id, 'FINAL');
    await writeRunToSheet(token, run);
    return run;
  }
  if (run.state !== 'DOWNLOADED_1080' && !(run.state === 'RETRYABLE_ERROR' && run.resumeState === 'LOGO_PROCESSING')) throw new Error('A2_1080_VIDEO_REQUIRED');
  if (!run.video1080Path) throw new Error('A2_1080_PATH_MISSING');
  if (run.state === 'RETRYABLE_ERROR') run = await pipelineRunStore.retry(run.id);
  else run = await pipelineRunStore.transition(run.id, 'LOGO_PROCESSING');
  try {
    await writeRunToSheet(token, run);
    const dateKey = new Date().toISOString().slice(0, 10);
    const result = await postBridge('/pipeline/finalize', token, {
      runId: run.id, sku: run.sku, sourcePath: run.video1080Path, dateKey,
    });
    run = await pipelineRunStore.transition(run.id, 'LOGO_DONE', {
      video1080Path: result.video1080Path || run.video1080Path,
      outputDirectory: result.outputDirectory,
      finalPath: result.finalPath,
    });
    await writeRunToSheet(token, run);
    run = await pipelineRunStore.transition(run.id, 'FINAL');
    await writeRunToSheet(token, run);
    return run;
  } catch (error: any) {
    await pipelineRunStore.markRetryableError(run.id, {
      code: 'LOGO_PROCESS_FAILED', stage: 'LOGO_PROCESSING', retryable: true,
      message: String(error?.message || 'A2_LOGO_PROCESS_FAILED').slice(0, 500),
    });
    throw error;
  }
}
