import { QueueJob, QueueItem } from './types';
import { QueueState, TERMINAL_STATES } from '../domain/models';
import { db } from '../storage/db';
import { providerRegistry } from '../providers/registry';
import { getSettings } from '../storage/chromeStorage';

type EventListener = (job: QueueJob) => void;

export class QueueEngine {
  private static instance: QueueEngine;
  private jobs: Map<string, QueueJob> = new Map();
  private isProcessing = false;
  private isPaused = false;
  private listeners: Set<EventListener> = new Set();
  private activeRunningCount: Map<string, number> = new Map(); // provider -> active slot count

  private submissions = new Map<string, Promise<QueueJob>>();
  private readyPromise: Promise<void> | null = null;
  private isInitialized = false;

  public constructor() {
    this.readyPromise = this.initialize();
  }

  public static getInstance(): QueueEngine {
    if (!QueueEngine.instance) {
      QueueEngine.instance = new QueueEngine();
    }
    return QueueEngine.instance;
  }

  /**
   * Readiness Promise: Guarantees that bootReconciliation runs exactly once
   * per worker initialization, and all operations (submit, claim, query) wait for it.
   */
  public async waitForReady(): Promise<void> {
    if (this.isInitialized) return;
    if (!this.readyPromise) {
      this.readyPromise = this.initialize();
    }
    return this.readyPromise;
  }

  private async initialize(): Promise<void> {
    if (this.isInitialized) return;
    await this.bootReconciliation();
    this.isInitialized = true;
  }

  public subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(job: QueueJob): void {
    for (const listener of this.listeners) {
      try {
        listener({ ...job });
      } catch (e) {
        console.error('[QueueEngine] Listener error:', e);
      }
    }

    // Broadcast state snapshot to UI side panel/tabs without duplicating QueueEngine
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      try {
        chrome.runtime.sendMessage({
          action: 'QUEUE_STATE_CHANGED',
          jobs: this.getJobs(),
        }).catch(() => {});
      } catch (e) {}
    }
  }

  public async bootReconciliation(): Promise<void> {
    try {
      const activeJobs = await db.jobs.toArray();
      for (const storedJob of activeJobs) {
        const storedItems = await db.queue_items.where('jobId').equals(storedJob.id).toArray();
        const items: QueueItem[] = storedItems.map((si) => ({
          id: si.id,
          jobId: si.jobId,
          prompt: si.prompt,
          mediaType: (si.settings?.mediaType || 'Image') as 'Image' | 'Video',
          provider: si.provider,
          model: si.settings?.model,
          ratio: si.settings?.ratio,
          duration: si.settings?.duration,
          quantity: si.settings?.quantity,
          refMediaIds: si.refMediaIds,
          executionHandle: si.executionHandle,
          frames:si.frames, prepareOnly:si.prepareOnly,
          startedAt: si.startedAt,
          completedAt: si.completedAt,
          state: (si.state === 'running' || si.state === 'submitting' ? 'needs_reconciliation' : si.state) as QueueState,
          outputs: si.outputs,
          error: si.error,
          retryCount: si.retryCount || 0,
          createdAt: si.startedAt || Date.now(),
        }));

        const hasReconcile = items.some((i) => i.state === 'needs_reconciliation');
        const job: QueueJob = {
          id: storedJob.id,
          owner: storedJob.owner,
          label: storedJob.label,
          state: hasReconcile ? 'needs_reconciliation' : (storedJob.state as QueueState),
          items,
          progress: storedJob.progress,
          totalExpected: storedJob.totalItems,
          completedCount: storedJob.completedItems,
          failedCount: storedJob.failedItems,
          createdAt: storedJob.createdAt,
          updatedAt: storedJob.updatedAt,
          settings: storedJob.settings,
        };

        this.jobs.set(job.id, job);
      }
    } catch (err) { throw err; }
  }

  public async reconcileItem(jobId: string, itemId: string, forceResubmit: boolean = false): Promise<QueueItem | null> {
    await this.waitForReady();
    const job = this.jobs.get(jobId);
    if (!job) return null;
    const item = job.items.find((i) => i.id === itemId);
    if (!item) return null;

    if (!forceResubmit) {
      const adapter = providerRegistry.get(item.provider);
      try {
        const status = await adapter.getJobStatus(item.executionHandle || item.id);
        if (status.success && status.outputs && status.outputs.length > 0) {
          item.state = 'completed';
          item.outputs = status.outputs.map((o) => ({ id: o.id, url: o.url, mimeType: o.mimeType }));
          item.completedAt = Date.now();
          this.releaseProviderSlot(item.provider);
          job.completedCount += 1;
          this.checkJobCompletion(job);
          await this.persistJob(job);
          this.notify(job);
          return item;
        }
      } catch (err) {
        console.warn('[QueueEngine] Provider status probe error:', err);
      }
    }

    if (forceResubmit) {
      item.state = 'queued';
      item.error = undefined;
      job.state = 'queued';
      await this.persistJob(job);
      this.notify(job);
      this.processQueue();
      return item;
    }

    return item;
  }

  public submitJob(params: Parameters<QueueEngine['createJob']>[0]): Promise<QueueJob> {
    if (!params.id) return this.createJob(params);
    const existing = this.submissions.get(params.id);
    if (existing) return existing;
    const operation = this.createJob(params);
    this.submissions.set(params.id,operation);
    operation.finally(()=>this.submissions.delete(params.id!)).catch(()=>{});
    return operation;
  }

  private async createJob(params: {
    owner: string;
    label: string;
    prompts: string[];
    provider: string;
    mediaType?: 'Image' | 'Video';
    model?: string;
    ratio?: string;
    duration?: string;
    quantity?: number;
    refMediaIds?: string[];
    refMode?: "all"|"sequential"|"none";
    frames?: {firstFrameMediaId?:string;lastFrameMediaId?:string};
    prepareOnly?: boolean;
    autoDownload?: boolean;
    settings?: Record<string, any>;
    id?: string;
  }): Promise<QueueJob> {
    await this.waitForReady();
    const jobId = params.id || `job_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const existing = this.jobs.get(jobId);
    if (existing) return existing;
    const items: QueueItem[] = params.prompts.map((p, idx) => ({
      id: `${jobId}_item_${idx + 1}`,
      jobId,
      prompt: p.trim(),
      mediaType: params.mediaType || 'Image',
      provider: params.provider,
      model: params.model,
      ratio: params.ratio || '16:9',
      duration: params.duration || 'default',
      quantity: params.quantity || 1,
      refMediaIds: params.refMode === "none" ? [] : params.refMode === "sequential" ? (params.refMediaIds?.length ? [params.refMediaIds[idx % params.refMediaIds.length]] : []) : params.refMediaIds || [],
      frames:params.frames, prepareOnly:params.prepareOnly,
      state: 'queued',
      retryCount: 0,
      createdAt: Date.now(),
    }));

    const job: QueueJob = {
      id: jobId,
      owner: params.owner,
      label: params.label,
      state: 'queued',
      items,
      progress: 0,
      totalExpected: items.length,
      completedCount: 0,
      failedCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      autoDownload: params.autoDownload,
      settings: params.settings,
    };

    await this.persistJob(job);
    this.jobs.set(job.id, job);
    this.notify(job);

    this.processQueue();
    return job;
  }

  public async pauseJob(jobId: string): Promise<boolean> {
    await this.waitForReady();
    const job = this.jobs.get(jobId);
    if (!job || TERMINAL_STATES.includes(job.state)) return false;
    job.state = 'paused';
    job.updatedAt = Date.now();
    await this.persistJob(job);
    this.notify(job);
    return true;
  }

  public async resumeJob(jobId: string): Promise<boolean> {
    await this.waitForReady();
    const job = this.jobs.get(jobId);
    if (!job || job.state !== 'paused') return false;
    job.state = 'queued';
    job.updatedAt = Date.now();
    await this.persistJob(job);
    this.notify(job);
    this.processQueue();
    return true;
  }

  public async stopJob(jobId: string): Promise<boolean> {
    await this.waitForReady();
    const job = this.jobs.get(jobId);
    if (!job) return false;
    job.state = 'cancelled';
    for (const item of job.items) {
      if (!TERMINAL_STATES.includes(item.state)) {
        item.state = 'cancelled';
        this.releaseProviderSlot(item.provider);
      }
    }
    job.updatedAt = Date.now();
    await this.persistJob(job);
    this.notify(job);
    return true;
  }

  public async retryFailedItems(jobId: string): Promise<boolean> {
    await this.waitForReady();
    const job = this.jobs.get(jobId);
    if (!job) return false;
    let hasFailed = false;
    for (const item of job.items) {
      if (item.state === 'failed') {
        item.state = 'queued';
        item.error = undefined;
        item.retryCount += 1;
        hasFailed = true;
      }
    }
    if (hasFailed) {
      job.state = 'queued';
      job.updatedAt = Date.now();
      await this.persistJob(job);
      this.notify(job);
      this.processQueue();
      return true;
    }
    return false;
  }

  private releaseProviderSlot(provider: string) {
    const current = this.activeRunningCount.get(provider) || 1;
    this.activeRunningCount.set(provider, Math.max(0, current - 1));
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessing || this.isPaused) return;
    this.isProcessing = true;

    try {
      const settings = await getSettings();
      const concurrency = settings.concurrency || 2;
      const delayBetween = (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test')
        ? 0
        : (settings.delayBetweenMs || 2000);

      for (const job of this.jobs.values()) {
        if (job.state !== 'queued' && job.state !== 'running') continue;

        for (const item of job.items) {
          if (item.state !== 'queued') continue;

          const providerActive = this.activeRunningCount.get(item.provider) || 0;
          if (providerActive >= (item.provider==='flow'?1:concurrency)) {
            continue;
          }

          // Allocate provider slot
          this.activeRunningCount.set(item.provider, providerActive + 1);
          job.state = 'running';
          item.state = 'submitting';
          item.startedAt = Date.now();
          await this.persistJob(job);
          this.notify(job);

          if (delayBetween > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayBetween));
          }

          this.executeItem(job, item);
        }
      }
    } finally {
      this.isProcessing = false;
    }
  }

  private async executeItem(job: QueueJob, item: QueueItem): Promise<void> {
    let reachedTerminal = false;

    try {
      const adapter = providerRegistry.get(item.provider);
      item.state = 'running';
      await this.persistJob(job);
      this.notify(job);

      // Resolve reference media from DB
      const resolvedRefMedia: Array<{ id: string; name?:string; blob?: Blob; type: 'image' | 'video' | 'frame' }> = [];
      if (item.refMediaIds && item.refMediaIds.length > 0) {
        try {
          const stored = await db.media.bulkGet(item.refMediaIds);
          for (const m of stored) {
            if (m) {
              resolvedRefMedia.push({
                id: m.id, name:m.name,
                blob: m.data,
                type: m.mimeType.startsWith('video/') ? 'video' : 'image',
              });
            }
          }
        } catch (e) {
          throw e;
        }
      }

      if(resolvedRefMedia.length !== (item.refMediaIds?.length || 0))throw Error('REFERENCE_MEDIA_NOT_FOUND');
      const frameBlob=async(id?:string)=>{if(!id)return undefined;const m=await db.media.get(id);if(!m?.data)throw Error('FRAME_MEDIA_NOT_FOUND: '+id);return m.data;};
      const frames=item.frames?{firstFrame:await frameBlob(item.frames.firstFrameMediaId),lastFrame:await frameBlob(item.frames.lastFrameMediaId)}:undefined;
      const result = await adapter.submit({
        jobId: job.id,
        itemId: item.id,
        prompt: item.prompt,
        mediaType: item.mediaType,
        model: item.model,
        ratio: item.ratio,
        duration: item.duration,
        quantity: item.quantity,
        refMedia: resolvedRefMedia, frames, options:{prepareOnly:item.prepareOnly},
      });

      if (result.success && result.state === 'completed' && result.outputs && result.outputs.length > 0) {
        item.state = 'completed';
        item.outputs = result.outputs.map((o) => ({
          id: o.id,
          url: o.url,
          mimeType: o.mimeType,
        }));
        item.completedAt = Date.now();
        job.completedCount += 1;
        reachedTerminal = true;

        await this.recordHistory(job, item);
      } else if (result.state === 'running') {
        // ASYNC RUNNING: Task is active at provider.
        // DO NOT release concurrency slot until task finishes or fails!
        item.state = 'running';
        item.executionHandle = result.executionHandle;
        reachedTerminal = false;

        // Start background polling loop for this item
        this.trackRunningItem(job, item);
      } else if (result.state === 'needs_user_action') {
        item.state = 'needs_user_action';
        item.error = result.error;
        item.errorCode = result.errorCode;
        item.userActionPrompt = result.userActionPrompt;
        reachedTerminal = true;
      } else {
        item.state = 'failed';
        item.error = result.error || 'Provider did not return successful outputs';
        item.errorCode = result.errorCode;
        job.failedCount += 1;
        reachedTerminal = true;
      }
    } catch (err: any) {
      item.state = 'failed';
      item.error = err.message || 'Execution failed';
      job.failedCount += 1;
      reachedTerminal = true;
    } finally {
      // CRITICAL FIX: ONLY release provider slot if task has actually reached a terminal state!
      if (reachedTerminal) {
        this.releaseProviderSlot(item.provider);
      }

      this.checkJobCompletion(job);
      await this.persistJob(job);
      this.notify(job);

      this.processQueue();
    }
  }

  /**
   * Tracks an asynchronous running item until it completes or times out
   */
  public async trackRunningItem(job: QueueJob, item: QueueItem): Promise<void> {
    const adapter = providerRegistry.get(item.provider);
    const maxPollAttempts = 40; // 40 * 3s = 120s
    let attempts = 0;

    const pollInterval = setInterval(async () => {
      attempts++;
      if (item.state !== 'running' || TERMINAL_STATES.includes(job.state)) {
        clearInterval(pollInterval);
        this.releaseProviderSlot(item.provider);
        return;
      }

      try {
        const status = await adapter.getJobStatus(item.executionHandle || item.id);
        if (status.success && status.outputs && status.outputs.length > 0) {
          clearInterval(pollInterval);
          item.state = 'completed';
          item.outputs = status.outputs.map((o) => ({ id: o.id, url: o.url, mimeType: o.mimeType }));
          item.completedAt = Date.now();
          job.completedCount += 1;
          this.releaseProviderSlot(item.provider);

          this.checkJobCompletion(job);
          await this.persistJob(job);
          this.notify(job);
          this.processQueue();
        } else if (status.state === 'needs_user_action') {
          clearInterval(pollInterval);
          item.state='needs_user_action'; item.error=status.error; item.errorCode=status.errorCode; item.userActionPrompt=status.userActionPrompt;
          this.releaseProviderSlot(item.provider);this.checkJobCompletion(job);await this.persistJob(job);this.notify(job);
        } else if (status.state === 'needs_reconciliation') {
          clearInterval(pollInterval);
          item.state = 'needs_reconciliation';
          item.error = status.error || 'Snapshot lost or polling interrupted; manual reconciliation required.';
          this.releaseProviderSlot(item.provider);

          this.checkJobCompletion(job);
          await this.persistJob(job);
          this.notify(job);
          this.processQueue();
        } else if (status.state === 'failed') {
          clearInterval(pollInterval);
          item.state = 'failed';
          item.error = status.error || 'Task failed at provider';
          job.failedCount += 1;
          this.releaseProviderSlot(item.provider);

          this.checkJobCompletion(job);
          await this.persistJob(job);
          this.notify(job);
          this.processQueue();
        }
      } catch (e: any) {
        console.warn(`[QueueEngine] Polling error for item ${item.id}:`, e.message);
      }

      if (attempts >= maxPollAttempts) {
        clearInterval(pollInterval);
        if (item.state === 'running') {
          item.state = 'needs_reconciliation';
          item.error = 'Polling timeout exceeded. Check provider tab to verify generation status.';
          this.releaseProviderSlot(item.provider);
          this.checkJobCompletion(job);
          await this.persistJob(job);
          this.notify(job);
        }
      }
    }, 3000);
  }

  /**
   * Periodic Active Watchdog:
   * Only inspects tasks that exceeded absolute execution timeout (> 15 minutes) or are orphaned.
   * Absolutely DOES NOT mark active, validly running tasks as needs_reconciliation!
   */
  public async activeWatchdogCheck(): Promise<void> {
    await this.waitForReady();
    await this.processQueue();
    const now = Date.now();
    const TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes

    for (const job of this.jobs.values()) {
      if (job.state !== 'running') continue;

      for (const item of job.items) {
        if (item.state !== 'running') continue;

        if (item.startedAt && now - item.startedAt > TIMEOUT_MS) {
          console.warn(`[QueueEngine Watchdog] Item ${item.id} exceeded timeout of 15m. Marking needs_reconciliation.`);
          item.state = 'needs_reconciliation';
          item.error = 'Task exceeded 15 minute execution timeout.';
          this.releaseProviderSlot(item.provider);
          this.checkJobCompletion(job);
          await this.persistJob(job);
          this.notify(job);
        }
      }
    }
  }

  private checkJobCompletion(job: QueueJob): void {
    const total = job.items.length;
    const completed = job.items.filter((i) => i.state === 'completed').length;
    const failed = job.items.filter((i) => i.state === 'failed' || i.state === 'cancelled').length;
    const actionRequired = job.items.filter((i) => i.state === 'needs_user_action').length;
    const needsReconcile = job.items.filter((i) => i.state === 'needs_reconciliation').length;

    job.progress = total > 0 ? Math.round(((completed + failed) / total) * 100) : 100;
    job.completedCount = completed;
    job.failedCount = failed;

    if (actionRequired > 0) {
      job.state = 'needs_user_action';
    } else if (needsReconcile > 0) {
      job.state = 'needs_reconciliation';
    } else if (completed + failed >= total) {
      if (completed === total) {
        job.state = 'completed';
      } else if (completed > 0) {
        job.state = 'partial';
      } else {
        job.state = 'failed';
      }
    }
    job.updatedAt = Date.now();
  }

  private async recordHistory(job: QueueJob, item: QueueItem): Promise<void> {
    try {
      await db.history.add({
        id: `hist_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        type: (job.owner as any) || 'gen',
        title: job.label,
        provider: item.provider,
        model: item.model,
        prompt: item.prompt,
        config: { ratio: item.ratio, duration: item.duration },
        outputs: item.outputs?.map((o) => ({ url: o.url, type: o.mimeType })) || [],
        status: item.state === 'completed' ? 'completed' : 'failed',
        error: item.error,
        durationMs: (item.completedAt || Date.now()) - (item.startedAt || item.createdAt),
        createdAt: Date.now(),
      });
    } catch (e) {
      console.warn('[QueueEngine] Failed to save history entry:', e);
    }
  }

  private async persistJob(job: QueueJob): Promise<void> {
    try {
      await db.transaction("rw", db.jobs, db.queue_items, db.journal, async () => {
      await db.jobs.put({
        id: job.id,
        owner: job.owner,
        label: job.label,
        state: job.state,
        progress: job.progress,
        totalItems: job.totalExpected,
        completedItems: job.completedCount,
        failedItems: job.failedCount,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        settings: job.settings,
      });

      for (const item of job.items) {
        await db.queue_items.put({
          id: item.id,
          jobId: item.jobId,
          prompt: item.prompt,
          state: item.state,
          provider: item.provider,
          settings: {
            mediaType: item.mediaType,
            model: item.model,
            ratio: item.ratio,
            duration: item.duration,
            quantity: item.quantity,
          },
          executionHandle: item.executionHandle, frames:item.frames, prepareOnly:item.prepareOnly,
          refMediaIds: item.refMediaIds || [],
          outputs: item.outputs || [],
          error: item.error,
          retryCount: item.retryCount,
          startedAt: item.startedAt,
          completedAt: item.completedAt,
        });
      }

      await db.journal.add({
        id: `jn_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        timestamp: Date.now(),
        action: `JOB_STATE_${job.state.toUpperCase()}`,
        entityId: job.id,
        data: { progress: job.progress, completed: job.completedCount, failed: job.failedCount },
      });
      });
    } catch (err) { throw err; }
  }

  public getJobs(): QueueJob[] {
    return Array.from(this.jobs.values()).sort((a, b) => b.createdAt - a.createdAt);
  }

  public getJob(id: string): QueueJob | undefined {
    return this.jobs.get(id);
  }

  public getActiveSlots(provider: string): number {
    return this.activeRunningCount.get(provider) || 0;
  }
}

export const queueEngine = QueueEngine.getInstance();

