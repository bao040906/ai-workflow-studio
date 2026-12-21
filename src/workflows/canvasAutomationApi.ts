import type { StartImageNodeInfo } from './bulkInputImages';
import type { A1CanvasProduct, A1CanvasProductBranchSnapshot, A1ProductTemplateInfo, A1VideoProvider, A1WorkflowBranch } from './a1ProductWorkflow';

export interface CanvasAutomationApi {
  getStartImageNodes(): StartImageNodeInfo[];
  getA1ProductBranches(): A1CanvasProductBranchSnapshot[];
  validateProductTemplate(provider: A1VideoProvider): A1ProductTemplateInfo;
  replaceStartImages(files: File[] | FileList): Promise<{ replacedNodes: number; storedImages: number; nodeIds: string[] }>;
  addProductWorkflow(product: A1CanvasProduct): Promise<{ branch: A1WorkflowBranch; reused: boolean; workflowId: string }>;
  startProductBatch(nodeIds: string[]): Promise<{ started: boolean; nodeCount: number }>;
  run(): Promise<void>;
}

declare global {
  interface Window {
    aiwsCanvas?: CanvasAutomationApi;
  }
}

export {};
