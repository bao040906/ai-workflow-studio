import Dexie, { type Table } from 'dexie';
import type { PipelineRun } from '../pipeline/schema';
import type { NormalizedCatalogProduct } from '../pipeline/catalogSchema';

export interface StoredMedia {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  data: Blob;
  thumbnailUrl?: string;
  createdAt: number;
  provenance: {
    provider?: string;
    model?: string;
    taskId?: string;
    prompt?: string;
    source?: 'upload' | 'generation' | 'studio' | 'extract';
  };
}

export interface StoredJob {
  id: string;
  owner: string;
  label: string;
  state: string;
  progress: number;
  totalItems: number;
  completedItems: number;
  failedItems: number;
  createdAt: number;
  updatedAt: number;
  settings?: Record<string, any>;
}

export interface StoredQueueItem {
  id: string;
  jobId: string;
  prompt: string;
  state: string;
  provider: string;
  settings: Record<string, any>;
  refMediaIds: string[];
  outputs: Array<{ id: string; url: string; mimeType: string }>;
  error?: string;
  frames?: {firstFrameMediaId?:string;lastFrameMediaId?:string};
  prepareOnly?: boolean;
  executionHandle?: any;
  retryCount: number;
  startedAt?: number;
  completedAt?: number;
}

export interface StoredWorkflow {
  execution?: {delaySeconds?:number;stopOnError?:boolean;parallel?:boolean;retryCount?:number;timeoutSeconds?:number};
  id: string;
  name: string;
  description: string;
  version: number;
  nodes: any[];
  edges: any[];
  isTemplate?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface StoredStudioProject {
  id: string;
  name: string;
  sourceMediaId?: string;
  segments: any[];
  timeline: {
    duration: number;
    fps: number;
  };
  createdAt: number;
  updatedAt: number;
}

export interface StoredPrompt {
  id: string;
  title: string;
  content: string;
  category: string;
  tags: string[];
  variables: string[];
  isFavorite: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface StoredHistoryItem {
  id: string;
  type: 'gen' | 'workflow' | 'studio' | 'task' | 'mcp';
  title: string;
  provider: string;
  model?: string;
  prompt?: string;
  config: Record<string, any>;
  outputs: Array<{ url: string; type: string }>;
  status: 'completed' | 'failed' | 'cancelled';
  error?: string;
  durationMs: number;
  createdAt: number;
}

export interface StoredTemplate {
  id: string;
  type: 'workflow' | 'prompt' | 'studio';
  name: string;
  description: string;
  version: number;
  data: any;
  tags: string[];
  isBuiltin: boolean;
  createdAt: number;
}

export interface StoredJournalEntry {
  id: string;
  timestamp: number;
  action: string;
  entityId: string;
  data: any;
}

/** Durable idempotency and approval record for one product through the two-agent flow. */
export type StoredPipelineRun = PipelineRun;

export class AppDatabase extends Dexie {
  media!: Table<StoredMedia, string>;
  jobs!: Table<StoredJob, string>;
  queue_items!: Table<StoredQueueItem, string>;
  workflows!: Table<StoredWorkflow, string>;
  studio_projects!: Table<StoredStudioProject, string>;
  prompts!: Table<StoredPrompt, string>;
  history!: Table<StoredHistoryItem, string>;
  templates!: Table<StoredTemplate, string>;
  journal!: Table<StoredJournalEntry, string>;
  pipeline_runs!: Table<StoredPipelineRun, string>;
  catalog_products!: Table<NormalizedCatalogProduct, string>;

  constructor() {
    super('AIWorkflowStudioDB');

    // Schema version 1
    this.version(1).stores({
      media: 'id, name, mimeType, createdAt, provenance.source',
      jobs: 'id, state, owner, createdAt, updatedAt',
      queue_items: 'id, jobId, state, provider, retryCount',
      workflows: 'id, name, version, isTemplate, createdAt',
      studio_projects: 'id, name, createdAt, updatedAt',
      prompts: 'id, title, category, isFavorite, createdAt',
      history: 'id, type, provider, status, createdAt',
      templates: 'id, type, name, isBuiltin, createdAt',
      journal: 'id, timestamp, action, entityId',
    });

    // Version 2 adds a durable product-run ledger. Unique indexes prevent duplicate
    // deliveries and concurrent active runs from creating duplicate work.
    this.version(2).stores({
      media: 'id, name, mimeType, createdAt, provenance.source',
      jobs: 'id, state, owner, createdAt, updatedAt',
      queue_items: 'id, jobId, state, provider, retryCount',
      workflows: 'id, name, version, isTemplate, createdAt',
      studio_projects: 'id, name, createdAt, updatedAt',
      prompts: 'id, title, category, isFavorite, createdAt',
      history: 'id, type, provider, status, createdAt',
      templates: 'id, type, name, isBuiltin, createdAt',
      journal: 'id, timestamp, action, entityId',
      pipeline_runs: 'id, &idempotencyKey, &activeProductKey, &jobId, productKey, sourceKey, sku, batchId, state, updatedAt',
    });

    // Version 3 stores the latest normalized catalog snapshot locally. Writing
    // that snapshot to Sheets never needs to fetch Shopify again.
    this.version(3).stores({
      media: 'id, name, mimeType, createdAt, provenance.source',
      jobs: 'id, state, owner, createdAt, updatedAt',
      queue_items: 'id, jobId, state, provider, retryCount',
      workflows: 'id, name, version, isTemplate, createdAt',
      studio_projects: 'id, name, createdAt, updatedAt',
      prompts: 'id, title, category, isFavorite, createdAt',
      history: 'id, type, provider, status, createdAt',
      templates: 'id, type, name, isBuiltin, createdAt',
      journal: 'id, timestamp, action, entityId',
      pipeline_runs: 'id, &idempotencyKey, &activeProductKey, &jobId, productKey, sourceKey, sku, batchId, state, updatedAt',
      catalog_products: 'id, sourceKey, skuNormalized, productKey, skuMatchStatus, status, syncedAt, inLatestSync',
    });
  }
}

export const db = new AppDatabase();
