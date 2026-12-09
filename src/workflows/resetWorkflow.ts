import type { WorkflowDefinition } from './types';

/** Reset execution and explicitly bind all Flow nodes to the newly selected project. */
export function resetWorkflow(workflow: WorkflowDefinition, target?: { tabId: number; projectId: string }): WorkflowDefinition {
  return {
    ...workflow,
    nodes: workflow.nodes.map(node => {
      const { executionHandle, jobId, itemId, resultIdentifier, ...config } = node.data.config || {};
      if (node.data.type === 'flow_generate') {
        delete config.projectId; delete config.tabId;
        if (target) { config.projectId = target.projectId; config.tabId = target.tabId; }
      }
      return { ...node, data: { ...node.data, config, status: 'idle', progress: undefined, result: undefined, error: undefined } };
    }),
  };
}
