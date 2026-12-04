import { QueueState } from '../domain/models';

export interface QueueJob {
  id: string;
  owner: string; // 'gen' | 'workflow' | 'studio' | 'task' | 'mcp'
  label: string;
  state: QueueState;
  items: QueueItem[];
  progress: number;
  totalExpected: number;
  completedCount: number;
  failedCount: number;
  createdAt: number;
  updatedAt: number;
  settings?: Record<string, any>;
  autoDownload?: boolean;
}

export interface QueueItem {
  id: string;
  jobId: string;
  prompt: string;
  mediaType: 'Image' | 'Video';
  provider: string;
  model?: string;
  ratio?: string;
  duration?: string;
  quantity?: number;
  refMediaIds?: string[];
  state: QueueState;
  outputs?: Array<{ id: string; url: string; mimeType: string }>;
  error?: string;
  errorCode?: string;
  userActionPrompt?: string;
  retryCount: number;
  frames?: {firstFrameMediaId?:string;lastFrameMediaId?:string};
  prepareOnly?: boolean;
  executionHandle?: any;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
}
