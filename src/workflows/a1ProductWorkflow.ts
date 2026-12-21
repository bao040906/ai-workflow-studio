import type { WorkflowDefinition, WorkflowNodeType } from './types';

export type A1VideoProvider = 'flow' | 'muse';

export interface A1CanvasProduct {
  managedDownload?: boolean;
  catalogItemId?: string;
  source: string;
  sku: string;
  batchId?: string;
  title: string;
  productUrl: string;
  imageHash: string;
  jobId: string;
  idempotencyKey: string;
  promptVersion: string;
  provider: A1VideoProvider;
  ratio: string;
  imageDataUrl: string;
  imageName: string;
}

export interface A1WorkflowBranch {
  nodeIds: string[];
  startNodeId: string;
  outputNodeId: string;
  providerNodeId: string;
  executionState: 'ready' | 'running' | 'completed' | 'needs_reconciliation';
}

export interface A1CanvasProductBranchSnapshot {
  catalogItemId?: string;
  jobId: string;
  idempotencyKey: string;
  source: string;
  sku: string;
  title: string;
  productUrl: string;
  batchId: string;
  provider: A1VideoProvider;
  state: A1WorkflowBranch['executionState'];
  error?: string;
  videoDraftUrl?: string;
  downloadReceipt?: {downloadId:number;filename:string;bytes:number};
  executionHandle?: Record<string, unknown>;
}

interface TemplateBranch {
  nodeIds: Set<string>;
  startNodeId: string;
  providerNodeId: string;
  outputNodeId: string;
}

export interface A1ProductTemplateInfo {
  workflowId: string;
  nodeCount: number;
  startNodeId: string;
  providerNodeId: string;
  outputNodeId: string;
}

const GENERATOR_TYPES = new Set<WorkflowNodeType>(['flow_generate', 'muse']);

function ancestors(workflow: WorkflowDefinition, nodeId: string): Set<string> {
  const result = new Set([nodeId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of workflow.edges) {
      if (result.has(edge.target) && !result.has(edge.source)) {
        result.add(edge.source);
        changed = true;
      }
    }
  }
  return result;
}

function pathToNearestOutput(workflow: WorkflowDefinition, startId: string): string[] {
  const queue: Array<{ id: string; path: string[] }> = [{ id: startId, path: [startId] }];
  const visited = new Set([startId]);
  while (queue.length) {
    const current = queue.shift()!;
    const node = workflow.nodes.find(item => item.id === current.id);
    if (current.id !== startId && node?.data.type === 'output') return current.path;
    for (const edge of workflow.edges.filter(item => item.source === current.id)) {
      if (visited.has(edge.target)) continue;
      visited.add(edge.target);
      queue.push({ id: edge.target, path: [...current.path, edge.target] });
    }
  }
  return [startId];
}

function isDownstream(workflow: WorkflowDefinition, sourceId: string, targetId: string): boolean {
  const visited = new Set([sourceId]);
  const queue = [sourceId];
  while (queue.length) {
    const current = queue.shift()!;
    for (const edge of workflow.edges.filter(item => item.source === current)) {
      if (edge.target === targetId) return true;
      if (!visited.has(edge.target)) { visited.add(edge.target); queue.push(edge.target); }
    }
  }
  return false;
}

function chooseTemplate(workflow: WorkflowDefinition, provider: A1VideoProvider): TemplateBranch {
  const generators = workflow.nodes.filter(node => GENERATOR_TYPES.has(node.data.type) && !node.data.config?.a1Product?.jobId);
  const terminalGenerators = generators.filter(node => !generators.some(other => other.id !== node.id && isDownstream(workflow, node.id, other.id)));
  const preferredType: WorkflowNodeType = provider === 'flow' ? 'flow_generate' : 'muse';
  const ranked = terminalGenerators.map(node => {
    const upstream = ancestors(workflow, node.id);
    const references = workflow.nodes.filter(item => upstream.has(item.id) && item.data.type === 'reference_media');
    const prompts = workflow.nodes.filter(item => upstream.has(item.id) && item.data.type === 'text');
    const outputPath = pathToNearestOutput(workflow, node.id);
    return {
      node, upstream, references, prompts, outputPath,
      score: (node.data.type === preferredType ? 100 : 0) + (references.length ? 10 : 0) + (prompts.length ? 10 : 0) + (outputPath.length > 1 ? 2 : 0),
    };
  }).filter(item => item.references.length > 0 && item.prompts.length > 0)
    .sort((a, b) => b.score - a.score || a.node.position.y - b.node.position.y || a.node.position.x - b.node.position.x);
  const chosen = ranked[0];
  if (!chosen) throw new Error('A1_CANVAS_TEMPLATE_REQUIRED');

  const start = chosen.references
    .filter(node => !workflow.edges.some(edge => edge.target === node.id && chosen.upstream.has(edge.source)))
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)[0];
  if (!start) throw new Error('A1_CANVAS_START_IMAGE_REQUIRED');
  const nodeIds = new Set([...chosen.upstream, ...chosen.outputPath]);
  if (chosen.outputPath.length < 2 || workflow.nodes.find(node => node.id === chosen.outputPath.at(-1))?.data.type !== 'output') {
    throw new Error('A1_CANVAS_OUTPUT_REQUIRED');
  }
  return {
    nodeIds,
    startNodeId: start.id,
    providerNodeId: chosen.node.id,
    outputNodeId: chosen.outputPath.at(-1) || chosen.node.id,
  };
}

/** Validate the currently open project before A1 reads/queues selected Sheet rows. */
export function validateA1ProductTemplate(workflow: WorkflowDefinition, provider: A1VideoProvider): A1ProductTemplateInfo {
  const template = chooseTemplate(workflow, provider);
  return {
    workflowId: workflow.id,
    nodeCount: template.nodeIds.size,
    startNodeId: template.startNodeId,
    providerNodeId: template.providerNodeId,
    outputNodeId: template.outputNodeId,
  };
}

function resetNode(node: WorkflowDefinition['nodes'][number]): WorkflowDefinition['nodes'][number] {
  return { ...node, data: { ...node.data, status: 'idle', result: undefined, error: undefined, progress: undefined } };
}

function rewriteSlugMentions(value: any, mapping: Map<string, string>): any {
  if (typeof value === 'string') {
    let result = value;
    for (const [oldSlug, newSlug] of mapping) result = result.split('@' + oldSlug).join('@' + newSlug);
    return result;
  }
  if (Array.isArray(value)) return value.map(item => rewriteSlugMentions(item, mapping));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewriteSlugMentions(item, mapping)]));
  return value;
}

function configureProvider(node: WorkflowDefinition['nodes'][number], product: A1CanvasProduct): WorkflowDefinition['nodes'][number] {
  const type: WorkflowNodeType = product.provider === 'flow' ? 'flow_generate' : 'muse';
  const config = {
    ...node.data.config,
    mediaType: 'Video',
    // A1 uses Flow's current video selection; template model IDs are not Flow driver IDs.
    model: product.provider === 'flow' ? 'current-video' : 'spark-1.3',
    ratio: product.ratio || node.data.config?.ratio || '9:16',
    autoDownload: product.managedDownload ? false : node.data.config?.autoDownload,
    managedDownload: !!product.managedDownload,
    duration: product.provider === 'muse' ? (node.data.config?.duration || '10s') : (node.data.config?.duration || 'default'),
  };
  return {
    ...node,
    data: { ...node.data, type, label: product.provider === 'flow' ? 'Flow — Video Generate' : 'Muse — Video Generate', config },
  };
}

/**
 * A Flow video can use ordered first/last frames, while Muse needs ordered
 * reference ingredients. Only infer the Flow mapping when two source labels
 * clearly identify the natural/before image and finished/after image; leave
 * generic two-reference workflows untouched.
 */
function flowVideoFrameHandle(edge: WorkflowDefinition['edges'][number], workflow: WorkflowDefinition): string | undefined {
  const source = workflow.nodes.find(node => node.id === edge.source);
  const label = `${source?.data.label || ''} ${source?.data.config?.name || ''}`;
  if (/\b(natural|before|pre[- ]?manicure)\b|móng\s*tự\s*nhiên|ảnh\s*trước/i.test(label)) return 'first_frame';
  if (/\b(finished|final|after|design)\b|móng\s*(?:đã\s*)?hoàn\s*thiện|ảnh\s*sau/i.test(label)) return 'last_frame';
  return undefined;
}

function normalizeFlowVideoFrameEdges(
  edges: WorkflowDefinition['edges'],
  workflow: WorkflowDefinition,
  sourceGenerator: WorkflowDefinition['nodes'][number],
  provider: A1VideoProvider,
): WorkflowDefinition['edges'] {
  if (provider === 'muse') return edges.map(edge => edge.target === sourceGenerator.id && ['first_frame','last_frame'].includes(edge.targetHandle || '') ? {...edge,targetHandle:'ref_media'} : edge);
  if (provider !== 'flow' || (sourceGenerator.data.config?.mediaType || 'Video') !== 'Video') return edges;
  const references = edges.filter(edge => edge.target === sourceGenerator.id && edge.targetHandle === 'ref_media');
  if (references.length !== 2) return edges;
  const roles = references.map(edge => flowVideoFrameHandle(edge, workflow));
  if (roles.filter(Boolean).length !== 2 || new Set(roles).size !== 2) return edges;
  const roleByEdgeId = new Map(references.map((edge, index) => [edge.id, roles[index]!]));
  return edges.map(edge => roleByEdgeId.has(edge.id) ? { ...edge, targetHandle: roleByEdgeId.get(edge.id)! } : edge);
}

function findExistingBranch(workflow: WorkflowDefinition, jobId: string): WorkflowDefinition['nodes'] {
  return workflow.nodes.filter(node => node.data.config?.a1Product?.jobId === jobId);
}

function branchExecutionState(nodes: WorkflowDefinition['nodes'], generator: WorkflowDefinition['nodes'][number], output: WorkflowDefinition['nodes'][number]): A1WorkflowBranch['executionState'] {
  if (nodes.some(node => node.data.status === 'running')) return 'running';
  if (nodes.some(node => GENERATOR_TYPES.has(node.data.type) && node.data.status === 'failed')) return 'needs_reconciliation';
  if (generator.data.status === 'completed' && output.data.status === 'completed') return 'completed';
  return 'ready';
}

export interface AddA1WorkflowBranchResult {
  workflow: WorkflowDefinition;
  branch: A1WorkflowBranch;
  reused: boolean;
}

/** Clone the connected Canvas template branch once per product, retaining its prompts and wiring. */
export function addA1ProductWorkflow(
  workflow: WorkflowDefinition,
  product: A1CanvasProduct,
  media: { id: string; name: string },
): AddA1WorkflowBranchResult {
  if (!product.jobId.trim() || !product.sku.trim() || !product.imageHash.trim()) throw new Error('A1_CANVAS_PRODUCT_INVALID');

  const existing = findExistingBranch(workflow, product.jobId);
  if (existing.length) {
    const start = existing.find(node => node.data.config?.a1Product?.startImage);
    const generator = existing.find(node => node.data.config?.a1Product?.providerNode);
    const output = existing.find(node => node.data.config?.a1Product?.outputNode);
    if (!start || !generator || !output) throw new Error('A1_CANVAS_EXISTING_BRANCH_INVALID');
    if (start.data.config?.a1Product?.imageHash && start.data.config.a1Product.imageHash !== product.imageHash) {
      throw new Error('A1_CANVAS_JOB_IMAGE_CONFLICT');
    }
    const state = branchExecutionState(existing, generator, output);
    if (state === 'completed' || state === 'running' || state === 'needs_reconciliation') {
      return { workflow, reused: true, branch: { nodeIds: existing.map(node => node.id), startNodeId: start.id, providerNodeId: generator.id, outputNodeId: output.id, executionState: state } };
    }
    const nextNodes = workflow.nodes.map(node => {
      if (!existing.some(item => item.id === node.id)) return node;
      const config: Record<string, any> = { ...node.data.config, a1Product: { ...node.data.config?.a1Product, imageHash: product.imageHash } };
      if (node.id === start.id) Object.assign(config, { mediaId: media.id, mediaName: media.name, mediaUrl: undefined });
      if (node.id === generator.id) Object.assign(config, { ratio: product.ratio || config.ratio || '9:16' });
      const updated = { ...node, data: { ...node.data, config } };
      // A ready A1 branch may contain completed intermediate image nodes from
      // an earlier attempt. Their input image is not recorded with the result,
      // so reusing them can carry a previous product's visual into this run.
      // Re-run the whole branch from its selected source image before trying
      // the provider node again.
      return resetNode(updated);
    });
    return { workflow: { ...workflow, nodes: nextNodes }, reused: true, branch: { nodeIds: existing.map(node => node.id), startNodeId: start.id, providerNodeId: generator.id, outputNodeId: output.id, executionState: 'ready' } };
  }

  const template = chooseTemplate(workflow, product.provider);
  const templateNodes = workflow.nodes.filter(node => template.nodeIds.has(node.id));
  const sourceStart = templateNodes.find(node => node.id === template.startNodeId)!;
  const sourceGenerator = templateNodes.find(node => node.id === template.providerNodeId)!;
  const sourceOutput = templateNodes.find(node => node.id === template.outputNodeId)!;
  const batchSuffix = (crypto.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 18);
  const safeSku = product.sku.normalize('NFKC').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 30) || 'product';
  // Include the template index in the generated ID. Sanitized/sliced IDs can
  // otherwise collide when a project has two nodes with similar legacy IDs.
  const idMap = new Map(templateNodes.map((node, index) => [node.id, `a1_${safeSku}_${batchSuffix}_${index}_${node.id.replace(/[^A-Za-z0-9_-]/g, '_').slice(-28)}`]));
  const slugMap = new Map(templateNodes.filter(node => node.data.slug).map(node => [node.data.slug!, `${node.data.slug}_a1_${safeSku}_${batchSuffix}`]));
  const minX = Math.min(...templateNodes.map(node => node.position.x));
  const minY = Math.min(...templateNodes.map(node => node.position.y));
  const maxY = Math.max(...workflow.nodes.map(node => node.position.y));
  const templateHeight = Math.max(520, Math.max(...templateNodes.map(node => node.position.y)) - minY + 360);
  const templateWidth = Math.max(1500, Math.max(...templateNodes.map(node => node.position.x)) - minX + 600);
  const priorA1JobIds = new Set(workflow.nodes.map(node => node.data.config?.a1Product?.jobId).filter(Boolean));
  const productIndex = priorA1JobIds.size;
  const column = productIndex % 4;
  const row = Math.floor(productIndex / 4);
  const verticalBase = workflow.nodes.some(node => node.data.config?.a1Product?.jobId)
    ? Math.min(...workflow.nodes.filter(node => node.data.config?.a1Product?.jobId).map(node => node.position.y))
    : maxY + templateHeight + 300;
  const offsetX = column * (templateWidth + 300);
  const offsetY = verticalBase + row * (templateHeight + 300) - minY;
  const metadata = {
    catalogItemId: product.catalogItemId, jobId: product.jobId, idempotencyKey: product.idempotencyKey, source: product.source,
    sku: product.sku, title: product.title, productUrl: product.productUrl, batchId: product.batchId || product.jobId,
    imageHash: product.imageHash, promptVersion: product.promptVersion, provider: product.provider,
  };

  const clonedNodes = templateNodes.map(source => {
    const id = idMap.get(source.id)!;
    const clonedData = rewriteSlugMentions(structuredClone(source.data), slugMap);
    const config = { ...clonedData.config, a1Product: { ...metadata } };
    if (source.id === template.startNodeId) {
      Object.assign(config, { mediaId: media.id, mediaName: media.name, mediaUrl: undefined });
      config.a1Product = { ...metadata, startImage: true };
    }
    if (source.id === template.providerNodeId) config.a1Product = { ...metadata, providerNode: true };
    if (source.id === template.outputNodeId) config.a1Product = { ...metadata, outputNode: true };
    const cloned = resetNode({
      ...structuredClone(source), id,
      position: { x: source.position.x + offsetX, y: source.position.y + offsetY },
      data: {
        ...clonedData,
        label: `${clonedData.label} · ${product.sku}`,
        slug: clonedData.slug ? slugMap.get(source.data.slug!) : undefined,
        config,
      },
    });
    return source.id === template.providerNodeId ? configureProvider(cloned, product) : cloned;
  });
  const clonedEdges = normalizeFlowVideoFrameEdges(
    workflow.edges.filter(edge => template.nodeIds.has(edge.source) && template.nodeIds.has(edge.target)),
    workflow,
    sourceGenerator,
    product.provider,
  ).map(edge => ({
    ...edge,
    id: `a1_${batchSuffix}_${edge.id.replace(/[^A-Za-z0-9_-]/g, '_').slice(-32)}`,
    source: idMap.get(edge.source)!, target: idMap.get(edge.target)!,
  }));
  const next = { ...workflow, nodes: [...workflow.nodes, ...clonedNodes], edges: [...workflow.edges, ...clonedEdges] };
  const allIds = new Set<string>();
  for (const node of next.nodes) {
    if (!node.id || allIds.has(node.id)) throw new Error(`A1_CANVAS_DUPLICATE_NODE_ID:${node.id || '(empty)'}`);
    allIds.add(node.id);
    if (!Number.isFinite(node.position?.x) || !Number.isFinite(node.position?.y)) {
      throw new Error(`A1_CANVAS_INVALID_NODE_POSITION:${node.id}`);
    }
  }
  const nodeIds = clonedNodes.map(node => node.id);
  return {
    workflow: next, reused: false,
    branch: {
      nodeIds,
      startNodeId: idMap.get(sourceStart.id)!,
      providerNodeId: idMap.get(sourceGenerator.id)!,
      outputNodeId: idMap.get(sourceOutput.id)!,
      executionState: 'ready',
    },
  };
}

/** Read A1 branch state from the open Canvas project without changing its graph. */
export function listA1CanvasProductBranches(workflow: WorkflowDefinition): A1CanvasProductBranchSnapshot[] {
  const branches = new Map<string, WorkflowDefinition['nodes']>();
  for (const node of workflow.nodes) {
    const metadata = node.data.config?.a1Product;
    const jobId = typeof metadata?.jobId === 'string' ? metadata.jobId : '';
    if (!jobId) continue;
    const nodes = branches.get(jobId) || [];
    nodes.push(node);
    branches.set(jobId, nodes);
  }
  return [...branches.entries()].map(([jobId, nodes]) => {
    const generator = nodes.find(node => node.data.config?.a1Product?.providerNode);
    const output = nodes.find(node => node.data.config?.a1Product?.outputNode);
    const meta = generator?.data.config?.a1Product || nodes[0]?.data.config?.a1Product || {};
    const state = generator && output ? branchExecutionState(nodes, generator, output) : 'needs_reconciliation';
    const result = generator?.data.result;
    const videoDraftUrl = typeof result === 'string' ? result
      : typeof result?.url === 'string' ? result.url
      : typeof result?.outputUrl === 'string' ? result.outputUrl : undefined;
    const executionHandle = result && typeof result === 'object' && result.executionHandle && typeof result.executionHandle === 'object'
      ? result.executionHandle as Record<string, unknown> : undefined;
    const failed = nodes.find(node => node.data.status === 'failed');
    return {
      catalogItemId: String(meta.catalogItemId || ''),
      jobId,
      idempotencyKey: String(meta.idempotencyKey || ''),
      source: String(meta.source || ''),
      sku: String(meta.sku || ''),
      title: String(meta.title || ''),
      productUrl: String(meta.productUrl || ''),
      batchId: String(meta.batchId || jobId),
      provider: (meta.provider === 'muse' ? 'muse' : 'flow') as A1VideoProvider,
      state,
      error: failed?.data.error,
      videoDraftUrl,
      downloadReceipt: result?.downloadReceipt,
      executionHandle,
    };
  }).sort((a, b) => a.sku.localeCompare(b.sku));
}
