import { expect, it } from 'vitest';
import { manicureBranch } from '../src/workflows/manicureBranch';
import { addA1ProductWorkflow, validateA1ProductTemplate } from '../src/workflows/a1ProductWorkflow';
import { prepareA1Batch } from '../src/workflows/a1Batch';

const product = {
  source: 'aninail.com', sku: 'A1-TEST', title: 'A1 test item', productUrl: 'https://example.com/p',
  imageHash: 'image-hash', jobId: 'job-a1-test', idempotencyKey: 'idem-a1-test',
  promptVersion: 'a1-product-video-v1', provider: 'flow' as const, ratio: '9:16',
  imageDataUrl: 'data:image/png;base64,AA==', imageName: 'A1-TEST.png',
};

it('prepares a complete cloned Canvas branch as an acyclic A1 batch', () => {
  const source = manicureBranch('flow_generate');
  const { branch, workflow } = addA1ProductWorkflow(source, product, { id: 'media-a1-test', name: 'A1-TEST.png' });
  const prepared = prepareA1Batch(workflow, branch.nodeIds);

  expect(prepared.workflow.nodes).toHaveLength(branch.nodeIds.length);
  expect(prepared.workflow.edges.length).toBeGreaterThan(0);
  expect(prepared.workflow.nodes.find(node => node.id === branch.startNodeId)?.data.config.mediaId).toBe('media-a1-test');
  expect(prepared.workflow.nodes.find(node => node.id === branch.providerNodeId)?.data.config.mediaType).toBe('Video');
  expect(source.nodes).toHaveLength(8);
});

it('maps clearly labeled Flow before/finished images to first/last frames without changing the template or Muse refs', () => {
  const source = manicureBranch('flow_generate');
  const sourceVideo = source.nodes.find(node => node.id === 'video')!;
  source.edges = source.edges.map(edge =>
    edge.target === sourceVideo.id && ['first_frame', 'last_frame'].includes(edge.targetHandle || '')
      ? { ...edge, targetHandle: 'ref_media' }
      : edge,
  );
  const originalEdges = structuredClone(source.edges);

  const clonedFlow = addA1ProductWorkflow(source, product, { id: 'media-a1-flow-test', name: 'A1-TEST.png' });
  const flowVideoId = clonedFlow.branch.providerNodeId;
  const clonedNodes = clonedFlow.workflow.nodes.filter(node => clonedFlow.branch.nodeIds.includes(node.id));
  const naturalId = clonedNodes.find(node => node.data.label.includes('Natural nail image'))!.id;
  const finishedId = clonedNodes.find(node => node.data.label.includes('Finished nail image'))!.id;
  expect(clonedFlow.workflow.edges.find(edge => edge.target === flowVideoId && edge.source === naturalId)?.targetHandle).toBe('first_frame');
  expect(clonedFlow.workflow.edges.find(edge => edge.target === flowVideoId && edge.source === finishedId)?.targetHandle).toBe('last_frame');
  expect(source.edges).toEqual(originalEdges);

  const museProduct = { ...product, jobId: 'job-a1-muse-test', provider: 'muse' as const };
  const museBranch = addA1ProductWorkflow(source, museProduct, { id: 'media-a1-muse-test', name: 'A1-TEST.png' });
  expect(museBranch.workflow.edges.filter(edge => edge.target === museBranch.branch.providerNodeId && edge.targetHandle === 'ref_media')).toHaveLength(2);
});

it('validates the Canvas template before A1 claims selected Sheet rows', () => {
  const empty: any = { id: 'empty', name: 'Empty', description: '', version: 1, nodes: [], edges: [] };
  expect(() => validateA1ProductTemplate(empty, 'flow')).toThrow('A1_CANVAS_TEMPLATE_REQUIRED');

  const template = manicureBranch('flow_generate');
  const info = validateA1ProductTemplate(template, 'flow');
  expect(info.nodeCount).toBe(template.nodes.length);
  expect(info.startNodeId).toBe('reference');
  expect(info.providerNodeId).toBe('video');
  expect(info.outputNodeId).toBe('out');
});

it('keeps cloned node IDs unique when source IDs share the same sanitized suffix', () => {
  const source = manicureBranch('flow_generate');
  const commonSuffix = '1234567890123456789012345678';
  const replacements = new Map([['reference', `prefixA${commonSuffix}`], ['designPrompt', `prefixB${commonSuffix}`]]);
  source.nodes = source.nodes.map(node => ({ ...node, id: replacements.get(node.id) || node.id }));
  source.edges = source.edges.map(edge => ({
    ...edge,
    source: replacements.get(edge.source) || edge.source,
    target: replacements.get(edge.target) || edge.target,
  }));
  const { workflow, branch } = addA1ProductWorkflow(source, product, { id: 'media-a1-test', name: 'A1-TEST.png' });
  expect(new Set(workflow.nodes.map(node => node.id)).size).toBe(workflow.nodes.length);
  expect(branch.nodeIds).toHaveLength(8);
});

it('clears completed intermediate results when retrying a ready A1 branch', () => {
  const source = manicureBranch('flow_generate');
  const first = addA1ProductWorkflow(source, product, { id: 'media-a1-test', name: 'A1-TEST.png' });
  const priorOutput = first.branch.nodeIds[1];
  const withOldResult = {
    ...first.workflow,
    nodes: first.workflow.nodes.map(node => node.id === priorOutput
      ? { ...node, data: { ...node.data, status: 'completed' as const, result: 'https://flow.google.com/asb/wrong-old-product' } }
      : node),
  };

  const retry = addA1ProductWorkflow(withOldResult, product, { id: 'media-a1-test', name: 'A1-TEST.png' });
  expect(retry.reused).toBe(true);
  const retriedNode = retry.workflow.nodes.find(node => node.id === priorOutput)!;
  expect(retriedNode.data.status).toBe('idle');
  expect(retriedNode.data.result).toBeUndefined();
});

it('rejects missing nodes and cyclic branches before acknowledging Canvas Run', () => {
  const source = manicureBranch('flow_generate');
  expect(() => prepareA1Batch(source, ['missing-node'])).toThrow('A1_CANVAS_NODE_MISSING');

  const cycle = structuredClone(source);
  cycle.edges.push({ id: 'cycle-test', source: 'out', target: 'reference', targetHandle: 'ref_media' });
  expect(() => prepareA1Batch(cycle, cycle.nodes.map(node => node.id))).toThrow('A1_CANVAS_GRAPH_INVALID');
});
