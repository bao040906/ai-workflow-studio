/**
 * Queue Client for Extension UI (Side Panel, Pages, Tabs)
 * Pure messaging client: communicates exclusively with the single QueueEngine
 * owned by the background service worker. Does NOT instantiate QueueEngine.
 */

import { QueueJob, QueueItem } from './types';

type QueueListener = (jobs: QueueJob[]) => void;

export class QueueClient {
  private static instance: QueueClient;
  private listeners: Set<QueueListener> = new Set();
  private cachedJobs: QueueJob[] = [];

  private constructor() {
    this.initMessageListener();
    this.refreshSnapshot();
  }

  public static getInstance(): QueueClient {
    if (!QueueClient.instance) {
      QueueClient.instance = new QueueClient();
    }
    return QueueClient.instance;
  }

  private initMessageListener() {
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((message) => {
        if (message?.action === 'QUEUE_STATE_CHANGED' && Array.isArray(message?.jobs)) {
          this.cachedJobs = message.jobs;
          this.notifyListeners();
        }
      });
    }
  }

  private notifyListeners() {
    const copy = [...this.cachedJobs];
    for (const listener of this.listeners) {
      try {
        listener(copy);
      } catch (e) {
        console.error('[QueueClient] Listener error:', e);
      }
    }
  }

  public subscribe(listener: QueueListener): () => void {
    this.listeners.add(listener);
    listener([...this.cachedJobs]);
    return () => this.listeners.delete(listener);
  }

  public getCachedJobs(): QueueJob[] {
    return [...this.cachedJobs];
  }

  public async refreshSnapshot(): Promise<QueueJob[]> {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      return this.cachedJobs;
    }

    try {
      const response = await chrome.runtime.sendMessage({ action: 'QUEUE_GET_SNAPSHOT' });
      if (response?.success && Array.isArray(response?.jobs)) {
        this.cachedJobs = response.jobs;
        this.notifyListeners();
      }
    } catch (e) {
      console.warn('[QueueClient] Could not fetch queue snapshot from background:', e);
    }

    return this.cachedJobs;
  }

  public async submitJob(options: {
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
  }): Promise<QueueJob> {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      throw new Error('Chrome runtime messaging not available in current context.');
    }

    const response = await chrome.runtime.sendMessage({
      action: 'QUEUE_SUBMIT_JOB',
      payload: options,
    });

    if (!response?.success) {
      throw new Error(response?.error || 'Failed to submit job to background queue.');
    }

    await this.refreshSnapshot();
    return response.job;
  }

  public async pauseJob(jobId: string): Promise<boolean> {
    const res = await chrome.runtime.sendMessage({ action: 'QUEUE_PAUSE_JOB', payload: { jobId } });
    await this.refreshSnapshot();
    return !!res?.success;
  }

  public async resumeJob(jobId: string): Promise<boolean> {
    const res = await chrome.runtime.sendMessage({ action: 'QUEUE_RESUME_JOB', payload: { jobId } });
    await this.refreshSnapshot();
    return !!res?.success;
  }

  public async cancelJob(jobId: string): Promise<boolean> {
    const res = await chrome.runtime.sendMessage({ action: 'QUEUE_CANCEL_JOB', payload: { jobId } });
    await this.refreshSnapshot();
    return !!res?.success;
  }

  public async retryFailed(jobId: string): Promise<boolean> {
    const res = await chrome.runtime.sendMessage({ action: 'QUEUE_RETRY_FAILED', payload: { jobId } });
    await this.refreshSnapshot();
    return !!res?.success;
  }

  public async reconcileItem(jobId: string, itemId: string, forceResubmit: boolean = false): Promise<QueueItem | null> {
    const res = await chrome.runtime.sendMessage({
      action: 'QUEUE_RECONCILE_ITEM',
      payload: { jobId, itemId, forceResubmit },
    });
    await this.refreshSnapshot();
    return res?.item || null;
  }
}

export const queueClient = QueueClient.getInstance();
