import { describe, it, expect, vi } from 'vitest';
import { WorkflowEngine } from '../src/workflows/engine';
import { WorkflowDefinition } from '../src/workflows/types';
import { providerRegistry } from '../src/providers/registry';

describe('Workflow DAG Execution Engine', () => {
  it('uses this browser’s active Flow tab for A1 branches without changing regular Flow targets', async () => {
    const flow = providerRegistry.get('flow');
    const submit = vi.spyOn(flow, 'submit').mockResolvedValue({
      success: false, state: 'failed', errorCode: 'TEST_STOP', error: 'stop after checking target',
    } as any);
    const makeFlowWorkflow = (config: Record<string, any>): WorkflowDefinition => ({
      id: 'wf_flow_target', name: 'Flow target test', description: '', version: 1,
      execution: { flowProjectId: 'old-profile-project', flowTabId: 77 },
      nodes: [{
        id: 'flow', type: 'universal', position: { x: 0, y: 0 },
        data: { label: 'Flow video', type: 'flow_generate', config: { useOwnPrompt: true, prompt: 'test', ...config } },
      }],
      edges: [],
    });

    try {
      await WorkflowEngine.execute(makeFlowWorkflow({
        projectId: 'stale-template-project', tabId: 123, a1Product: { jobId: 'a1-job' },
      }));
      expect(submit.mock.calls[0][0].options.projectId).toBeUndefined();
      expect(submit.mock.calls[0][0].options.tabId).toBeUndefined();

      await WorkflowEngine.execute(makeFlowWorkflow({ projectId: 'explicit-project', tabId: 124 }));
      expect(submit.mock.calls[1][0].options.projectId).toBe('explicit-project');
      expect(submit.mock.calls[1][0].options.tabId).toBe(124);
    } finally {
      submit.mockRestore();
    }
  });

  it('should detect cycles and throw descriptive error', () => {
    const cyclicWf: WorkflowDefinition = {
      id: 'wf_cycle',
      name: 'Cyclic Workflow',
      description: 'Cycle test',
      version: 1,
      nodes: [
        { id: 'A', type: 'universal', position: { x: 0, y: 0 }, data: { label: 'Node A', type: 'text', config: {} } },
        { id: 'B', type: 'universal', position: { x: 0, y: 0 }, data: { label: 'Node B', type: 'text', config: {} } },
      ],
      edges: [
        { id: 'e1', source: 'A', target: 'B' },
        { id: 'e2', source: 'B', target: 'A' },
      ],
    };

    expect(() => WorkflowEngine.getExecutionOrder(cyclicWf)).toThrow(/cycle detected/i);
  });

  it('should execute linear DAG in topological order', async () => {
    const linearWf: WorkflowDefinition = {
      id: 'wf_linear',
      name: 'Linear Pipeline',
      description: 'Test text extract and formatting',
      version: 1,
      nodes: [
        {
          id: 'n_text',
          type: 'universal',
          position: { x: 0, y: 0 },
          data: {
            label: 'Source Text',
            type: 'text',
            slug: 'source',
            config: { text: 'Hello {{World}} from Studio' },
          },
        },
        {
          id: 'n_extract',
          type: 'universal',
          position: { x: 200, y: 0 },
          data: {
            label: 'Extract Marker',
            type: 'text_extract',
            slug: 'extracted',
            config: { mode: 'marker', markerStart: '{{', markerEnd: '}}' },
          },
        },
        {
          id: 'n_output',
          type: 'universal',
          position: { x: 400, y: 0 },
          data: {
            label: 'Final Output',
            type: 'output',
            config: {},
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'n_text', target: 'n_extract', targetHandle: 'text' },
        { id: 'e2', source: 'n_extract', target: 'n_output', targetHandle: 'input' },
      ],
    };

    const results = await WorkflowEngine.execute(linearWf);
    expect(results.get('n_text')).toBe('Hello {{World}} from Studio');
    expect(results.get('n_extract')).toBe('World');
    expect(results.get('n_output')).toEqual({
      output: 'World',
      timestamp: expect.any(Number),
    });
  });

  it('should evaluate Condition node and skip unmatched branch', async () => {
    const branchWf: WorkflowDefinition = {
      id: 'wf_branch',
      name: 'Condition Branching',
      description: 'Branch test',
      version: 1,
      nodes: [
        {
          id: 'cond',
          type: 'universal',
          position: { x: 0, y: 0 },
          data: {
            label: 'Is Active?',
            type: 'condition',
            config: { valueA: 'YES', valueB: 'YES', operator: 'equals' },
          },
        },
        {
          id: 'true_node',
          type: 'universal',
          position: { x: 200, y: -50 },
          data: { label: 'True Branch', type: 'text', config: { text: 'Condition was TRUE' } },
        },
        {
          id: 'false_node',
          type: 'universal',
          position: { x: 200, y: 50 },
          data: { label: 'False Branch', type: 'text', config: { text: 'Condition was FALSE' } },
        },
      ],
      edges: [
        { id: 'e_true', source: 'cond', sourceHandle: 'true', target: 'true_node' },
        { id: 'e_false', source: 'cond', sourceHandle: 'false', target: 'false_node' },
      ],
    };

    const results = await WorkflowEngine.execute(branchWf);
    expect(results.get('true_node')).toBe('Condition was TRUE');
    expect(results.get('false_node')).toBeUndefined(); // Skipped!
  });
});
