import { ProviderAdapter } from './types';
import { ProviderCapabilities, ProviderJobRequest, ProviderJobResult } from '../domain/models';

export abstract class BaseAdapter implements ProviderAdapter {
  abstract readonly id: string;
  abstract readonly name: string;
  abstract readonly description: string;
  abstract readonly models: Array<{ id: string; name: string; type: 'image' | 'video' | 'both'; defaultRatio?: string }>;

  abstract getCapabilities(): ProviderCapabilities;

  async getStatus(): Promise<{ ready: boolean; authenticated: boolean; details?: string }> {
    return { ready: true, authenticated: true };
  }

  validateInput(request: ProviderJobRequest): { valid: boolean; errors: string[] } {
    const errors: string[] = [];
    if (!request.prompt || !request.prompt.trim()) {
      errors.push('Prompt is required.');
    }
    const caps = this.getCapabilities();
    if (request.refMedia && request.refMedia.length > caps.maxRefImages) {
      errors.push(`Maximum ${caps.maxRefImages} reference images allowed for this provider.`);
    }
    return {
      valid: errors.length === 0,
      errors,
    };
  }

  abstract submit(request: ProviderJobRequest): Promise<ProviderJobResult>;

  async getJobStatus(identifierOrHandle: string | any): Promise<ProviderJobResult> {
    return {
      success: false,
      state: 'needs_reconciliation',
      errorCode: 'STATUS_PROBE_UNAVAILABLE',
    };
  }

  async cancel(jobId: string): Promise<boolean> {
    return false;
  }
}
