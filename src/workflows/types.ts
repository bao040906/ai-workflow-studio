import { PortType } from '../domain/models';

export type WorkflowNodeType =
  | 'flow_generate'
  | 'chatgpt'
  | 'grok'
  | 'gemini'
  | 'muse'
  | 'ai_agent'
  | 'text'
  | 'text_extract'
  | 'reference_media'
  | 'wait'
  | 'download'
  | 'merge_videos'
  | 'telegram'
  | 'note_group'
  | 'transform'
  | 'condition'
  | 'merge_data'
  | 'output';

export interface WorkflowNodeData {
  label: string;
  type: WorkflowNodeType;
  slug?: string;
  enabled?: boolean;
  config: Record<string, any>;
  result?: any;
  status?: 'idle' | 'running' | 'completed' | 'failed' | 'skipped';
  error?: string;
  progress?: number;
}

export interface NodePortDef {
  id: string;
  name: string;
  type: PortType;
  label: string;
}

export interface WorkflowDefinition {
  execution?: {delaySeconds?:number;stopOnError?:boolean;parallel?:boolean;retryCount?:number;timeoutSeconds?:number};
  id: string;
  name: string;
  description: string;
  version: number;
  nodes: Array<{
    id: string;
    type: string;
    position: { x: number; y: number };
    data: WorkflowNodeData;
    style?: Record<string, any>;
  }>;
  edges: Array<{
    id: string;
    source: string;
    sourceHandle?: string;
    target: string;
    targetHandle?: string;
  }>;
}

export const PORT_COLORS: Record<PortType, string> = {
  text: '#9333ea',   // Purple
  image: '#3b82f6',  // Blue
  video: '#ec4899',  // Pink
  frame: '#14b8a6',  // Teal
  any: '#94a3b8',    // Gray
};

export function arePortsCompatible(sourceType: PortType, targetType: PortType): boolean {
  if (sourceType === 'any' || targetType === 'any') return true;
  if (sourceType === targetType) return true;
  if (sourceType === 'image' && targetType === 'frame') return true;
  if (sourceType === 'frame' && targetType === 'image') return true;
  return false;
}
