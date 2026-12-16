import { WorkflowEngine } from './engine';
import type { WorkflowDefinition } from './types';

export interface PreparedA1Batch {
  workflow: WorkflowDefinition;
  nodeIds: string[];
}

/** Select complete A1 branches and validate their graph before Canvas acknowledges Run. */
export function prepareA1Batch(workflow: WorkflowDefinition, requestedNodeIds: string[]): PreparedA1Batch {
  const nodeIds = [...new Set(requestedNodeIds)];
  if (!nodeIds.length) return { workflow: { ...workflow, nodes: [], edges: [] }, nodeIds };

  const present = new Set(workflow.nodes.map(node => node.id));
  const missing = nodeIds.filter(id => !present.has(id));
  if (missing.length) throw new Error(`A1_CANVAS_NODE_MISSING|${missing.slice(0, 5).join(', ')}`);

  const included = new Set(nodeIds);
  const batch: WorkflowDefinition = {
    ...workflow,
    nodes: workflow.nodes.filter(node => included.has(node.id)),
    edges: workflow.edges.filter(edge => included.has(edge.source) && included.has(edge.target)),
  };
  try {
    WorkflowEngine.getExecutionOrder(batch);
  } catch (error: any) {
    throw new Error(`A1_CANVAS_GRAPH_INVALID|${String(error?.message || error)}`);
  }
  return { workflow: batch, nodeIds };
}
