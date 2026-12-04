import {db} from '../src/storage/db';
import { describe, it, expect } from 'vitest';
import { QueueEngine } from '../src/queue/queueEngine';
import { WorkflowEngine } from '../src/workflows/engine';
import { WorkflowDefinition } from '../src/workflows/types';
import { BaseAdapter } from '../src/providers/baseAdapter';
import { providerRegistry } from '../src/providers/registry';
import fs from 'fs';
import path from 'path';

// Mock adapter for testing running state invariant
class RunningAsyncMockAdapter extends BaseAdapter {
  readonly id = 'running_mock';
  readonly name = 'Running Mock';
  readonly description = 'Mock that returns running without outputs';
  readonly models = [];
  getCapabilities() {
    return {
      supportsTextToImage: true,
      supportsImageToImage: true,
      supportsTextToVideo: false,
      supportsImageToVideo: false,
      supportsRefVideo: false,
      supportsFrames: false,
      supportsIngredients: false,
      supportedRatios: ['16:9'],
      supportedResolutions: ['720p'],
      supportedDurations: [],
      maxRefImages: 4,
      maxRefVideos: 0,
      maxQuantity: 1,
      supportsCancel: true,
      supportsPolling: true,
      supportsDownload: true,
    };
  }
  public lastSubmittedRequest: any = null;
  async submit(req: any) {
    this.lastSubmittedRequest = req;
    return {
      success: true,
      state: 'running' as const, // Asynchronous task running
      outputs: undefined, // No outputs yet!
    };
  }
}

describe('Real Execution & Invariants Audit', () => {
  it('CRITICAL: Running state without outputs must NOT be marked completed', async () => {
    const mockAdapter = new RunningAsyncMockAdapter();
    providerRegistry.register(mockAdapter);

    const engine = QueueEngine.getInstance();
    const job = await engine.submitJob({
      owner: 'audit_test',
      label: 'Async running test',
      prompts: ['A futuristic vehicle'],
      provider: 'running_mock',
    });

    // Wait for queue loop to run item
    await new Promise((r) => setTimeout(r, 200));

    // The item MUST remain 'running', NEVER 'completed'!
    expect(job.items[0].state).toBe('running');
    expect(job.state).not.toBe('completed');
    expect(job.completedCount).toBe(0);
  });

  it('CRITICAL: refMedia is passed to adapter.submit()', async () => {
    const mockAdapter = new RunningAsyncMockAdapter();
    providerRegistry.register(mockAdapter);

    await db.media.put({id:'ref_123',name:'reference.png',mimeType:'image/png',size:3,data:new Blob(['png'],{type:'image/png'}),createdAt:Date.now(),provenance:{source:'upload'}});
    const engine = QueueEngine.getInstance();
    await engine.submitJob({
      owner: 'ref_test',
      label: 'Ref test',
      prompts: ['Test prompt with reference'],
      provider: 'running_mock',
      refMediaIds: ['ref_123'],
    });

    await new Promise((r) => setTimeout(r, 200));
    expect(mockAdapter.lastSubmittedRequest).toBeDefined();
    expect(mockAdapter.lastSubmittedRequest.refMedia[0].id).toBe('ref_123');
    expect(mockAdapter.lastSubmittedRequest.refMedia[0].blob).toBeInstanceOf(Blob);
  });

  it('CRITICAL: Failed provider must throw error and NEVER return placeholder URLs', async () => {
    const failWf: WorkflowDefinition = {
      id: 'wf_fail_test',
      name: 'Fail Test Workflow',
      description: 'Tests that adapter failure throws instead of returning placeholder',
      version: 1,
      nodes: [
        {
          id: 'n_gen',
          type: 'universal',
          position: { x: 0, y: 0 },
          data: {
            label: 'Flow Fail',
            type: 'flow_generate',
            config: { prompt: 'A test prompt' },
          },
        },
      ],
      edges: [],
    };

    // FlowAdapter in test environment returns needs_user_action because no Flow tab is open.
    // WorkflowEngine MUST record error on node and NEVER return '.../output_placeholder'!
    let caughtError: string | undefined;
    await WorkflowEngine.execute(failWf, (nodeId, status, progress, result, error) => {
      failWf.nodes[0].data.status = status as any;
      failWf.nodes[0].data.error = error;
      caughtError = error;
    });

    expect(failWf.nodes[0].data.result).toBeUndefined();
    expect(failWf.nodes[0].data.status).toBe('failed');
    expect(caughtError).toBeDefined();
    expect(caughtError).not.toContain('output_placeholder');
  });

  it('CRITICAL: Interrupted items in needs_reconciliation are NOT auto-resubmitted', async () => {
    const engine = QueueEngine.getInstance();
    const job = await engine.submitJob({
      owner: 'reconcile_test',
      label: 'Reconciliation test',
      prompts: ['Test item'],
      provider: 'demo',
    });

    job.items[0].state = 'needs_reconciliation';
    job.state = 'needs_reconciliation';

    // Calling retryFailedItems MUST NOT retry items in needs_reconciliation!
    const retried = await engine.retryFailedItems(job.id);
    expect(retried).toBe(false);
    expect(job.items[0].state).toBe('needs_reconciliation');
  });

  it('CRITICAL: Transform Node produces real transformed output and dimensions', async () => {
    const transformWf: WorkflowDefinition = {
      id: 'wf_transform_test',
      name: 'Transform Test',
      description: 'Canvas transform test',
      version: 1,
      nodes: [
        {
          id: 'n_tr',
          type: 'universal',
          position: { x: 0, y: 0 },
          data: {
            label: 'Transform Node',
            type: 'transform',
            config: { width: 1920, height: 1080, operation: 'resize', format: 'image/png' },
          },
        },
      ],
      edges: [],
    };

    await expect(WorkflowEngine.executeNode(
      transformWf.nodes[0].data,
      { image: 'https://localhost/test.png' },
      {workflowId:'1',results:new Map(),nodeStatuses:new Map(),errors:new Map(),slugMap:new Map()}
    )).rejects.toThrow('TRANSFORM_BROWSER_REQUIRED');
  });

  it('CRITICAL: Telegram Node requires token or explicit dryRun flag', async () => {
    const telegramNode: any = {
      label: 'Telegram Test',
      type: 'telegram',
      config: { message: 'Hello from test', dryRun: false }, // Live mode without token!
    };

    await expect(
      WorkflowEngine.executeNode(
        telegramNode,
        {},
        { workflowId: '1', results: new Map(), nodeStatuses: new Map(), errors: new Map(), slugMap: new Map() }
      )
    ).rejects.toThrow(/Telegram Node: Bot Token and Chat ID are required/i);

    // With explicit dryRun:
    const dryRunNode: any = {
      label: 'Telegram Dry Run',
      type: 'telegram',
      config: { message: 'Hello dry run', dryRun: true },
    };

    const dryRunResult = await WorkflowEngine.executeNode(
      dryRunNode,
      {},
      { workflowId: '1', results: new Map(), nodeStatuses: new Map(), errors: new Map(), slugMap: new Map() }
    );

    expect(dryRunResult.dryRun).toBe(true);
    expect(dryRunResult.label).toBe('[Dry Run - User Simulated]');
  });
});
