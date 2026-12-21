/**
 * Core Domain Models & Finite State Machine Definitions
 */

export type QueueState =
  | 'draft'
  | 'validating'
  | 'queued'
  | 'preparing'
  | 'submitting'
  | 'running'
  | 'paused'
  | 'needs_user_action'
  | 'needs_reconciliation'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'cancelled';

export const TERMINAL_STATES: QueueState[] = ['completed', 'partial', 'failed', 'cancelled'];
export const ACTIVE_STATES: QueueState[] = ['queued', 'preparing', 'submitting', 'running'];

export type PortType = 'text' | 'image' | 'video' | 'frame' | 'any';

export interface PortDefinition {
  name: string;
  type: PortType;
  label: string;
  required?: boolean;
  multiple?: boolean;
  description?: string;
}

export interface ProviderCapabilities {
  supportsTextToImage: boolean;
  supportsImageToImage: boolean;
  supportsTextToVideo: boolean;
  supportsImageToVideo: boolean;
  supportsRefVideo: boolean;
  supportsFrames: boolean; // First / last frame
  supportsIngredients: boolean;
  supportedRatios: string[];
  supportedResolutions: string[];
  supportedDurations: string[];
  maxRefImages: number;
  maxRefVideos: number;
  maxQuantity: number;
  supportsCancel: boolean;
  supportsPolling: boolean;
  supportsDownload: boolean;
}

export interface ProviderJobRequest {
  jobId: string;
  itemId: string;
  prompt: string;
  mediaType: 'Image' | 'Video';
  model?: string;
  ratio?: string;
  duration?: string;
  resolution?: string;
  quantity?: number;
  refMedia?: Array<{ id: string; name?: string; existingName?: string; url?: string; blob?: Blob; mimeType?: string; base64?: string; type: 'image' | 'video' | 'frame' }>;
  frames?: {
    firstFrame?: string | Blob | Record<string, any>;
    lastFrame?: string | Blob | Record<string, any>;
  };
  options?: Record<string, any>;
}

export interface FlowExecutionHandle {
  tabId: number;
  projectId: string;
  jobId: string;
  itemId: string;
  resultIdentifier: string;
}

export interface ProviderJobResult {
  downloadReceipt?: { downloadId: number; filename: string; bytes: number; url?: string; resolution?: string };
  success: boolean;
  state: QueueState;
  outputs?: Array<{
    id: string;
    url: string;
    blob?: Blob;
    mimeType: string;
    width?: number;
    height?: number;
    duration?: number;
  }>;
  error?: string;
  errorCode?: string;
  stage?: string;
  message?: string;
  userActionPrompt?: string;
  executionHandle?: FlowExecutionHandle | any;
}
