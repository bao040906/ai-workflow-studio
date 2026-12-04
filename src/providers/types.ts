import { ProviderCapabilities, ProviderJobRequest, ProviderJobResult } from '../domain/models';

export interface ProviderAdapter {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly models: Array<{ id: string; name: string; type: 'image' | 'video' | 'both'; defaultRatio?: string }>;
  getCapabilities(): ProviderCapabilities;
  getStatus(): Promise<{ ready: boolean; authenticated: boolean; details?: string }>;
  validateInput(request: ProviderJobRequest): { valid: boolean; errors: string[] };
  submit(request: ProviderJobRequest): Promise<ProviderJobResult>;
  getJobStatus(identifierOrHandle: string | any): Promise<ProviderJobResult>;
  cancel(jobId: string): Promise<boolean>;
}
