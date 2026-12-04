import { describe, it, expect } from 'vitest';
import { WorkflowEngine } from '../src/workflows/engine';
import { WorkflowDefinition } from '../src/workflows/types';

describe('Workflow DAG Execution Engine', () => {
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
